import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../admin-types';

export type CloudProvider = 'aws' | 'azure' | 'gcp' | 'cloudflare' | 'kubernetes' | 'on_prem';

export type CloudPricingEntry = ReferenceDataConfig['cloudPricing'][number];

export interface NormalizedInfraResource {
  id: string;
  address: string;
  provider: CloudProvider;
  type: string;
  name: string;
  region?: string;
  sku?: string;
  attached?: boolean;
  publicIp?: boolean;
  sizeGb?: number;
  ageDays?: number;
  avgCpuPct?: number;
  activeConnections?: number;
  monthlyCostUsd?: number;
  monthlyCostInr?: number;
  tags?: Record<string, string>;
  raw?: Record<string, unknown>;
}

export type DriftFindingKind =
  | 'Configuration Drift'
  | 'Unmanaged Shadow Resource'
  | 'Missing In Live'
  | 'Cost Waste';

export type DriftSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface IacDriftFinding {
  id: string;
  resourceAddress: string;
  provider: CloudProvider;
  resourceType: string;
  kind: DriftFindingKind;
  severity: DriftSeverity;
  detail: string;
  recommendedFix: string;
  monthlyWasteUsd: number;
  monthlyWasteInr: number;
  declaredSku?: string;
  liveSku?: string;
}

export interface IacAnalysisSummary {
  declaredCount: number;
  liveCount: number;
  driftedCount: number;
  shadowCount: number;
  missingCount: number;
  wasteCount: number;
  totalMonthlyWasteUsd: number;
  totalMonthlyWasteInr: number;
  totalAnnualWasteInr: number;
  detectedIacFormat: string;
  detectedLiveFormat: string;
  findings: IacDriftFinding[];
  declaredResources: NormalizedInfraResource[];
  liveResources: NormalizedInfraResource[];
}

const DEFAULT_USD_TO_INR = 84;

function inferUsdToInr(pricing: CloudPricingEntry[]): number {
  const sample = pricing.find((p) => p.monthlyUsd > 0 && p.monthlyInr > 0);
  return sample ? Math.round((sample.monthlyInr / sample.monthlyUsd) * 100) / 100 : DEFAULT_USD_TO_INR;
}

export function inferProviderFromType(resourceType: string): CloudProvider {
  const t = resourceType.toLowerCase();
  if (t.startsWith('aws_') || t.includes('ec2') || t.includes('ebs') || t.includes('aws::')) return 'aws';
  if (t.startsWith('azurerm_') || t.startsWith('microsoft.') || t.includes('azure')) return 'azure';
  if (t.startsWith('google_') || t.includes('gcp') || t.includes('compute.googleapis')) return 'gcp';
  if (t.startsWith('cloudflare_')) return 'cloudflare';
  if (t.startsWith('kubernetes_') || t.startsWith('helm_')) return 'kubernetes';
  return 'on_prem';
}

export function estimateSkuMonthlyCost(
  sku: string | undefined,
  resourceType: string,
  pricing: CloudPricingEntry[] = DEFAULT_REFERENCE_DATA.cloudPricing,
  sizeGb?: number,
): { monthlyUsd: number; monthlyInr: number } {
  const fx = inferUsdToInr(pricing);
  const cleanSku = (sku || '').toLowerCase().trim();
  const cleanType = resourceType.toLowerCase();

  // 1. Direct match against Admin Reference Data cloudPricing
  if (cleanSku) {
    const direct = pricing.find(
      (p) =>
        p.sku.toLowerCase() === cleanSku ||
        p.sku.toLowerCase().startsWith(`${cleanSku} `) ||
        p.sku.toLowerCase().includes(cleanSku),
    );
    if (direct) {
      return {
        monthlyUsd: Number(direct.monthlyUsd.toFixed(2)),
        monthlyInr: Number(direct.monthlyInr.toFixed(0)),
      };
    }
  }

  // 2. Heuristic estimation anchored to Admin pricing table averages
  const avgComputeUsd =
    pricing.filter((p) => p.provider !== 'Homelab').reduce((s, p) => s + p.monthlyUsd, 0) /
    Math.max(1, pricing.filter((p) => p.provider !== 'Homelab').length);

  if (cleanType.includes('disk') || cleanType.includes('ebs') || cleanType.includes('volume')) {
    const gb = sizeGb && sizeGb > 0 ? sizeGb : 128;
    const perGbUsd = cleanSku.includes('premium') || cleanSku.includes('gp3') || cleanSku.includes('io') ? 0.12 : 0.06;
    const usd = Number((gb * perGbUsd).toFixed(2));
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  if (cleanType.includes('snapshot')) {
    const gb = sizeGb && sizeGb > 0 ? sizeGb : 100;
    const usd = Number((gb * 0.05).toFixed(2));
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  if (cleanType.includes('public_ip') || cleanType.includes('eip') || cleanType.includes('publicipaddresses')) {
    const usd = 3.65;
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  if (cleanType.includes('load_balancer') || cleanType.includes('elb') || cleanType.includes('alb') || cleanType.includes('lb')) {
    const usd = 22.5;
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  if (cleanType.includes('firewall')) {
    const usd = 912;
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  if (cleanSku) {
    // Infer vCPU multiplier from common AWS/Azure/GCP SKU size tokens
    let mult = 1;
    if (/\.2?xlarge|d8|e8|standard-8/i.test(cleanSku)) mult = 4;
    else if (/\.xlarge|d4|e4|standard-4/i.test(cleanSku)) mult = 2;
    else if (/\.large|d2|b2|standard-2/i.test(cleanSku)) mult = 1;
    else if (/\.micro|\.small|b1/i.test(cleanSku)) mult = 0.35;
    const usd = Number((avgComputeUsd * mult).toFixed(2));
    return { monthlyUsd: usd, monthlyInr: Math.round(usd * fx) };
  }

  return { monthlyUsd: 0, monthlyInr: 0 };
}

function normalizeResourceKey(resource: NormalizedInfraResource): string {
  return resource.name.toLowerCase().trim() || resource.id.toLowerCase().trim();
}

/**
 * Parses Terraform state (v4), Terraform plan JSON (`terraform show -json`),
 * Terraform HCL, Bicep, Azure Resource Graph JSON, AWS EC2/EBS/EIP/ELB/Config JSON,
 * or normalized resource JSON arrays — entirely in-browser.
 */
export function parseInfrastructureInput(
  rawText: string,
  pricing: CloudPricingEntry[] = DEFAULT_REFERENCE_DATA.cloudPricing,
): { format: string; resources: NormalizedInfraResource[] } {
  const trimmed = rawText.trim();
  if (!trimmed) return { format: 'Empty', resources: [] };
  const fx = inferUsdToInr(pricing);

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown> | unknown[];

      // 1. Terraform State JSON v4 (`version: 4`, `resources: [...]`)
      if (!Array.isArray(parsed) && typeof parsed.version === 'number' && Array.isArray(parsed.resources)) {
        const out: NormalizedInfraResource[] = [];
        for (const r of parsed.resources as Array<Record<string, unknown>>) {
          if (r.mode === 'data') continue;
          const type = String(r.type || 'unknown');
          const name = String(r.name || 'unnamed');
          const instances = Array.isArray(r.instances) ? (r.instances as Array<Record<string, unknown>>) : [{}];
          instances.forEach((inst, idx) => {
            const attrs = (inst.attributes && typeof inst.attributes === 'object'
              ? inst.attributes
              : {}) as Record<string, unknown>;
            const sku =
              String(attrs.instance_type || attrs.vm_size || attrs.sku || attrs.storage_account_type || attrs.type || '')
                .trim() || undefined;
            const sizeGb = Number(attrs.size || attrs.disk_size_gb || 0) || undefined;
            const attached =
              attrs.attached !== undefined
                ? Boolean(attrs.attached)
                : attrs.state === 'available'
                  ? false
                  : attrs.association_id === null || attrs.managed_by === null
                    ? false
                    : true;
            const publicIp = Boolean(
              attrs.associate_public_ip_address ||
                attrs.public_ip ||
                attrs.public_ip_address ||
                type.includes('eip') ||
                type.includes('public_ip'),
            );
            const est = estimateSkuMonthlyCost(sku, type, pricing, sizeGb);
            const suffix = instances.length > 1 ? `[${idx}]` : '';
            out.push({
              id: String(attrs.id || `${name}${suffix}`),
              address: `${type}.${name}${suffix}`,
              provider: inferProviderFromType(type),
              type,
              name: `${name}${suffix}`,
              region: String(attrs.availability_zone || attrs.location || attrs.region || '') || undefined,
              sku,
              attached,
              publicIp,
              sizeGb,
              monthlyCostUsd: Number(attrs.monthly_cost_usd) || est.monthlyUsd,
              monthlyCostInr: Number(attrs.monthly_cost_inr) || est.monthlyInr,
              tags: (attrs.tags && typeof attrs.tags === 'object' ? (attrs.tags as Record<string, string>) : undefined),
              raw: attrs,
            });
          });
        }
        return { format: 'Terraform State JSON (v4)', resources: out };
      }

      // 2. Terraform Plan JSON (`terraform show -json`: `planned_values` or `resource_changes`)
      if (
        !Array.isArray(parsed) &&
        (parsed.planned_values || Array.isArray(parsed.resource_changes))
      ) {
        const out: NormalizedInfraResource[] = [];
        const plannedRoot = (parsed.planned_values as { root_module?: { resources?: Array<Record<string, unknown>> } })
          ?.root_module?.resources;
        const changes = Array.isArray(parsed.resource_changes)
          ? (parsed.resource_changes as Array<Record<string, unknown>>)
          : [];

        if (Array.isArray(plannedRoot) && plannedRoot.length > 0) {
          for (const r of plannedRoot) {
            const type = String(r.type || 'unknown');
            const name = String(r.name || 'unnamed');
            const vals = (r.values && typeof r.values === 'object' ? r.values : {}) as Record<string, unknown>;
            const sku = String(vals.instance_type || vals.vm_size || vals.sku || '').trim() || undefined;
            const sizeGb = Number(vals.size || vals.disk_size_gb || 0) || undefined;
            const est = estimateSkuMonthlyCost(sku, type, pricing, sizeGb);
            out.push({
              id: String(r.address || `${type}.${name}`),
              address: String(r.address || `${type}.${name}`),
              provider: inferProviderFromType(type),
              type,
              name,
              sku,
              attached: vals.attached !== false,
              publicIp: Boolean(vals.associate_public_ip_address || vals.public_ip),
              sizeGb,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: vals,
            });
          }
        } else {
          for (const rc of changes) {
            const type = String(rc.type || 'unknown');
            const name = String(rc.name || 'unnamed');
            const change = (rc.change && typeof rc.change === 'object' ? rc.change : {}) as Record<string, unknown>;
            const after = (change.after && typeof change.after === 'object' ? change.after : {}) as Record<string, unknown>;
            const sku = String(after.instance_type || after.vm_size || after.sku || '').trim() || undefined;
            const sizeGb = Number(after.size || after.disk_size_gb || 0) || undefined;
            const est = estimateSkuMonthlyCost(sku, type, pricing, sizeGb);
            out.push({
              id: String(rc.address || `${type}.${name}`),
              address: String(rc.address || `${type}.${name}`),
              provider: inferProviderFromType(type),
              type,
              name,
              sku,
              attached: after.attached !== false,
              publicIp: Boolean(after.associate_public_ip_address || after.public_ip),
              sizeGb,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: after,
            });
          }
        }
        return { format: 'Terraform Plan JSON', resources: out };
      }

      // 3. AWS CLI / AWS Config JSON (`Reservations`, `Volumes`, `Addresses`, `LoadBalancers`, `Snapshots`, `configurationItems`)
      if (
        !Array.isArray(parsed) &&
        (Array.isArray(parsed.Reservations) ||
          Array.isArray(parsed.Volumes) ||
          Array.isArray(parsed.Addresses) ||
          Array.isArray(parsed.LoadBalancers) ||
          Array.isArray(parsed.Snapshots) ||
          Array.isArray(parsed.configurationItems))
      ) {
        const out: NormalizedInfraResource[] = [];

        if (Array.isArray(parsed.Reservations)) {
          for (const res of parsed.Reservations as Array<{ Instances?: Array<Record<string, unknown>> }>) {
            for (const inst of res.Instances || []) {
              const tagsArr = Array.isArray(inst.Tags) ? (inst.Tags as Array<{ Key: string; Value: string }>) : [];
              const nameTag = tagsArr.find((t) => t.Key === 'Name')?.Value;
              const name = nameTag || String(inst.InstanceId || 'ec2-instance');
              const sku = String(inst.InstanceType || '') || undefined;
              const est = estimateSkuMonthlyCost(sku, 'aws_instance', pricing);
              out.push({
                id: String(inst.InstanceId || name),
                address: `aws_instance.${name}`,
                provider: 'aws',
                type: 'aws_instance',
                name,
                sku,
                attached: true,
                publicIp: Boolean(inst.PublicIpAddress),
                avgCpuPct: typeof inst.AvgCpuPct === 'number' ? inst.AvgCpuPct : undefined,
                monthlyCostUsd: est.monthlyUsd,
                monthlyCostInr: est.monthlyInr,
                raw: inst,
              });
            }
          }
        }

        if (Array.isArray(parsed.Volumes)) {
          for (const vol of parsed.Volumes as Array<Record<string, unknown>>) {
            const volId = String(vol.VolumeId || 'ebs-vol');
            const tagsArr = Array.isArray(vol.Tags) ? (vol.Tags as Array<{ Key: string; Value: string }>) : [];
            const name = tagsArr.find((t) => t.Key === 'Name')?.Value || volId;
            const sizeGb = Number(vol.Size || 100);
            const sku = String(vol.VolumeType || 'gp3');
            const state = String(vol.State || '').toLowerCase();
            const attachments = Array.isArray(vol.Attachments) ? vol.Attachments : [];
            const attached = state !== 'available' && attachments.length > 0;
            const est = estimateSkuMonthlyCost(sku, 'aws_ebs_volume', pricing, sizeGb);
            out.push({
              id: volId,
              address: `aws_ebs_volume.${name}`,
              provider: 'aws',
              type: 'aws_ebs_volume',
              name,
              sku,
              sizeGb,
              attached,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: vol,
            });
          }
        }

        if (Array.isArray(parsed.Addresses)) {
          for (const addr of parsed.Addresses as Array<Record<string, unknown>>) {
            const allocId = String(addr.AllocationId || addr.PublicIp || 'eip');
            const attached = Boolean(addr.AssociationId || addr.InstanceId);
            const est = estimateSkuMonthlyCost('eip', 'aws_eip', pricing);
            out.push({
              id: allocId,
              address: `aws_eip.${allocId}`,
              provider: 'aws',
              type: 'aws_eip',
              name: allocId,
              sku: 'ElasticIP',
              attached,
              publicIp: true,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: addr,
            });
          }
        }

        if (Array.isArray(parsed.LoadBalancers)) {
          for (const lb of parsed.LoadBalancers as Array<Record<string, unknown>>) {
            const name = String(lb.LoadBalancerName || 'alb');
            const activeConnections =
              typeof lb.ActiveConnections === 'number'
                ? lb.ActiveConnections
                : typeof lb.TargetCount === 'number'
                  ? lb.TargetCount
                  : undefined;
            const est = estimateSkuMonthlyCost(String(lb.Type || 'application'), 'aws_lb', pricing);
            out.push({
              id: String(lb.LoadBalancerArn || name),
              address: `aws_lb.${name}`,
              provider: 'aws',
              type: 'aws_lb',
              name,
              sku: String(lb.Type || 'application'),
              attached: activeConnections === undefined ? true : activeConnections > 0,
              activeConnections,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: lb,
            });
          }
        }

        if (Array.isArray(parsed.Snapshots)) {
          for (const snap of parsed.Snapshots as Array<Record<string, unknown>>) {
            const snapId = String(snap.SnapshotId || 'snap');
            const sizeGb = Number(snap.VolumeSize || 100);
            const startTime = snap.StartTime ? new Date(String(snap.StartTime)).getTime() : NaN;
            const ageDays = Number.isFinite(startTime)
              ? Math.max(0, Math.floor((Date.now() - startTime) / (24 * 3600 * 1000)))
              : Number(snap.AgeDays || 0);
            const est = estimateSkuMonthlyCost('snapshot', 'aws_ebs_snapshot', pricing, sizeGb);
            out.push({
              id: snapId,
              address: `aws_ebs_snapshot.${snapId}`,
              provider: 'aws',
              type: 'aws_ebs_snapshot',
              name: snapId,
              sizeGb,
              ageDays,
              attached: true,
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: snap,
            });
          }
        }

        if (Array.isArray(parsed.configurationItems)) {
          for (const ci of parsed.configurationItems as Array<Record<string, unknown>>) {
            const type = String(ci.resourceType || 'aws_resource').toLowerCase().replace(/::/g, '_');
            const name = String(ci.resourceName || ci.resourceId || 'resource');
            const cfg = (ci.configuration && typeof ci.configuration === 'object' ? ci.configuration : {}) as Record<
              string,
              unknown
            >;
            const sku = String(cfg.instanceType || cfg.volumeType || '') || undefined;
            const est = estimateSkuMonthlyCost(sku, type, pricing, Number(cfg.size || 0) || undefined);
            out.push({
              id: String(ci.resourceId || name),
              address: `${type}.${name}`,
              provider: 'aws',
              type,
              name,
              sku,
              attached: cfg.state !== 'available',
              publicIp: Boolean(cfg.publicIpAddress),
              monthlyCostUsd: est.monthlyUsd,
              monthlyCostInr: est.monthlyInr,
              raw: cfg,
            });
          }
        }

        return { format: 'AWS Export JSON', resources: out };
      }

      // 4. Azure Resource Graph JSON (`{ data: [...] }` or array with `Microsoft.*` types)
      const listCandidate = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.data)
          ? parsed.data
          : Array.isArray(parsed.resources)
            ? parsed.resources
            : null;

      if (listCandidate) {
        const items = listCandidate as Array<Record<string, unknown>>;
        const isAzureGraph = items.some((x) => typeof x.type === 'string' && x.type.toLowerCase().startsWith('microsoft.'));
        const out: NormalizedInfraResource[] = items.map((item, idx) => {
          const props = (item.properties && typeof item.properties === 'object'
            ? item.properties
            : {}) as Record<string, unknown>;
          const type = String(item.type || 'cloud_resource');
          const name = String(item.name || item.id || `resource_${idx + 1}`);
          const skuObj = item.sku as { name?: string } | string | undefined;
          const hwProfile = props.hardwareProfile as { vmSize?: string } | undefined;
          const sku =
            (typeof skuObj === 'string' ? skuObj : skuObj?.name) ||
            hwProfile?.vmSize ||
            (typeof item.instanceType === 'string' ? item.instanceType : undefined);
          const sizeGb = Number(props.diskSizeGB || item.sizeGb || 0) || undefined;
          const diskState = String(props.diskState || '').toLowerCase();
          const attached =
            item.attached !== undefined
              ? Boolean(item.attached)
              : diskState === 'unattached'
                ? false
                : type.toLowerCase().includes('publicipaddresses') && !props.ipConfiguration
                  ? false
                  : true;
          const publicIp = Boolean(item.publicIp || props.publicIPAddress || type.toLowerCase().includes('publicip'));
          const est = estimateSkuMonthlyCost(sku, type, pricing, sizeGb);
          const rawInr = Number(item.monthlyCostInr || item.monthly_cost_inr || 0);
          const rawUsd = Number(item.monthlyCostUsd || item.monthly_cost_usd || 0);
          const monthlyCostUsd = rawUsd > 0 ? rawUsd : rawInr > 0 ? Number((rawInr / fx).toFixed(2)) : est.monthlyUsd;
          const monthlyCostInr = rawInr > 0 ? rawInr : rawUsd > 0 ? Math.round(rawUsd * fx) : est.monthlyInr;

          return {
            id: String(item.id || name),
            address: `${type}.${name}`,
            provider: inferProviderFromType(type),
            type,
            name,
            region: String(item.location || item.region || '') || undefined,
            sku,
            attached,
            publicIp,
            sizeGb,
            ageDays: typeof item.ageDays === 'number' ? item.ageDays : undefined,
            avgCpuPct: typeof item.avgCpuPct === 'number' ? item.avgCpuPct : undefined,
            activeConnections: typeof item.activeConnections === 'number' ? item.activeConnections : undefined,
            monthlyCostUsd,
            monthlyCostInr,
            tags: item.tags && typeof item.tags === 'object' ? (item.tags as Record<string, string>) : undefined,
            raw: item,
          };
        });
        return {
          format: isAzureGraph ? 'Azure Resource Graph JSON' : 'Normalized JSON Inventory',
          resources: out,
        };
      }
    } catch {
      // Fall through to HCL / Bicep parser
    }
  }

  // 5. Terraform HCL & Bicep source parser
  const resources: NormalizedInfraResource[] = [];
  const tfRe = /resource\s+"([^"]+)"\s+"([^"]+)"\s*\{([\s\S]*?)\}/g;
  let m: RegExpExecArray | null;
  let foundTf = false;
  while ((m = tfRe.exec(trimmed)) !== null) {
    foundTf = true;
    const [, type, name, body] = m;
    const sku = body.match(/(?:sku|instance_type|vm_size|storage_account_type)\s*=\s*"([^"]+)"/i)?.[1];
    const sizeGb = Number(body.match(/(?:size|disk_size_gb)\s*=\s*([0-9.]+)/i)?.[1] || 0) || undefined;
    const attached = !/attached\s*=\s*false/i.test(body);
    const publicIp = /(?:public_ip|associate_public_ip_address)\s*=\s*true/i.test(body);
    const rawInr = Number(body.match(/monthly_cost_inr\s*=\s*([0-9.]+)/i)?.[1] || 0);
    const rawUsd = Number(body.match(/monthly_cost_usd\s*=\s*([0-9.]+)/i)?.[1] || 0);
    const est = estimateSkuMonthlyCost(sku, type, pricing, sizeGb);
    resources.push({
      id: name,
      address: `${type}.${name}`,
      provider: inferProviderFromType(type),
      type,
      name,
      sku,
      sizeGb,
      attached,
      publicIp,
      monthlyCostUsd: rawUsd > 0 ? rawUsd : rawInr > 0 ? Number((rawInr / fx).toFixed(2)) : est.monthlyUsd,
      monthlyCostInr: rawInr > 0 ? rawInr : rawUsd > 0 ? Math.round(rawUsd * fx) : est.monthlyInr,
    });
  }

  const bicepRe = /resource\s+(\w+)\s+'([^']+)'\s*=\s*\{([\s\S]*?)\}/g;
  let foundBicep = false;
  while ((m = bicepRe.exec(trimmed)) !== null) {
    foundBicep = true;
    const [, name, type, body] = m;
    const sku = body.match(/(?:name|vmSize):\s*'([^']+)'/i)?.[1];
    const est = estimateSkuMonthlyCost(sku, type, pricing);
    resources.push({
      id: name,
      address: `${type}.${name}`,
      provider: inferProviderFromType(type),
      type,
      name,
      sku,
      attached: true,
      publicIp: false,
      monthlyCostUsd: est.monthlyUsd,
      monthlyCostInr: est.monthlyInr,
    });
  }

  return {
    format: foundTf ? 'Terraform HCL' : foundBicep ? 'Azure Bicep' : 'Unrecognized Format',
    resources,
  };
}

/**
 * Compares declared IaC resources against live cloud inventory and flags:
 * - Configuration drift (SKU change, unexpected public IP exposure)
 * - Unmanaged shadow resources (ClickOps drift)
 * - Missing in live environment
 * - Cloud waste heuristics (unattached disks/EBS, unassociated Public/Elastic IPs,
 *   old snapshots >90d, idle VMs <5% CPU, idle load balancers)
 */
export function analyzeIacDriftAndCost(
  iacText: string,
  liveText: string,
  pricing: CloudPricingEntry[] = DEFAULT_REFERENCE_DATA.cloudPricing,
): IacAnalysisSummary {
  const fx = inferUsdToInr(pricing);
  const declaredParsed = parseInfrastructureInput(iacText, pricing);
  const liveParsed = parseInfrastructureInput(liveText, pricing);

  const declared = declaredParsed.resources;
  const live = liveParsed.resources;

  const declaredMap = new Map<string, NormalizedInfraResource>();
  for (const d of declared) {
    declaredMap.set(normalizeResourceKey(d), d);
  }
  const liveMap = new Map<string, NormalizedInfraResource>();
  for (const l of live) {
    liveMap.set(normalizeResourceKey(l), l);
  }

  const findings: IacDriftFinding[] = [];
  let seq = 1;
  const pushFinding = (f: Omit<IacDriftFinding, 'id'>) => {
    findings.push({ id: `iac_f_${seq++}`, ...f });
  };

  for (const l of live) {
    const key = normalizeResourceKey(l);
    const d = declaredMap.get(key);
    const estLiveCost =
      l.monthlyCostUsd && l.monthlyCostUsd > 0
        ? { monthlyUsd: l.monthlyCostUsd, monthlyInr: l.monthlyCostInr || Math.round(l.monthlyCostUsd * fx) }
        : estimateSkuMonthlyCost(l.sku, l.type, pricing, l.sizeGb);

    if (!d) {
      pushFinding({
        resourceAddress: l.address,
        provider: l.provider,
        resourceType: l.type,
        kind: 'Unmanaged Shadow Resource',
        severity: l.publicIp ? 'Critical' : 'High',
        detail: `Exists in live ${l.provider.toUpperCase()} state (${l.sku || l.type}) but is absent from IaC definitions (ClickOps drift).`,
        recommendedFix: `Import into Terraform state (\`terraform import ${l.address} ${l.id}\`) or decommission if unapproved.`,
        monthlyWasteUsd: l.attached === false ? 0 : estLiveCost.monthlyUsd,
        monthlyWasteInr: l.attached === false ? 0 : estLiveCost.monthlyInr,
        liveSku: l.sku,
      });
    } else {
      // SKU drift
      if (d.sku && l.sku && d.sku.toLowerCase() !== l.sku.toLowerCase()) {
        const dCostUsd = d.monthlyCostUsd || estimateSkuMonthlyCost(d.sku, d.type, pricing, d.sizeGb).monthlyUsd;
        const deltaUsd = Math.max(0, Number((estLiveCost.monthlyUsd - dCostUsd).toFixed(2)));
        const deltaInr = Math.max(0, Math.round(deltaUsd * fx));
        pushFinding({
          resourceAddress: l.address,
          provider: l.provider,
          resourceType: l.type,
          kind: 'Configuration Drift',
          severity: deltaUsd > 50 ? 'High' : 'Medium',
          detail: `Live SKU "${l.sku}" drifted from declared IaC SKU "${d.sku}".`,
          recommendedFix: `Run \`terraform plan -refresh-only\` and revert live SKU to "${d.sku}" or update IaC with FinOps approval.`,
          monthlyWasteUsd: deltaUsd,
          monthlyWasteInr: deltaInr,
          declaredSku: d.sku,
          liveSku: l.sku,
        });
      }

      // Public IP exposure drift
      if (d.publicIp === false && l.publicIp === true) {
        const pipEst = estimateSkuMonthlyCost('public_ip', 'public_ip', pricing);
        pushFinding({
          resourceAddress: l.address,
          provider: l.provider,
          resourceType: l.type,
          kind: 'Configuration Drift',
          severity: 'Critical',
          detail: 'Public IP attached in live cloud environment although IaC enforces private-only networking.',
          recommendedFix: 'Disassociate the public IP immediately and route ingress through private endpoint / bastion / VPN.',
          monthlyWasteUsd: pipEst.monthlyUsd,
          monthlyWasteInr: pipEst.monthlyInr,
        });
      }
    }

    // Cost waste heuristics
    const lowerType = l.type.toLowerCase();
    if (l.attached === false) {
      const isIp = lowerType.includes('ip') || lowerType.includes('eip');
      pushFinding({
        resourceAddress: l.address,
        provider: l.provider,
        resourceType: l.type,
        kind: 'Cost Waste',
        severity: estLiveCost.monthlyUsd >= 20 ? 'High' : 'Medium',
        detail: isIp
          ? 'Unassociated Public/Elastic IP incurring idle hourly billing.'
          : `Unattached/orphaned ${l.type} (${l.sizeGb ? `${l.sizeGb} GB` : l.sku || 'storage'}) still accruing monthly charges.`,
        recommendedFix: isIp
          ? 'Release the unused Public/Elastic IP address.'
          : 'Snapshot if retention is required, then delete the unattached disk/volume.',
        monthlyWasteUsd: estLiveCost.monthlyUsd,
        monthlyWasteInr: estLiveCost.monthlyInr,
        liveSku: l.sku,
      });
    }

    if (lowerType.includes('snapshot') && (l.ageDays ?? 0) > 90) {
      pushFinding({
        resourceAddress: l.address,
        provider: l.provider,
        resourceType: l.type,
        kind: 'Cost Waste',
        severity: 'Medium',
        detail: `Stale snapshot is ${l.ageDays} days old (>90d lifecycle threshold) consuming ${l.sizeGb || 100} GB.`,
        recommendedFix: 'Apply automated snapshot lifecycle retention (30–90 days) and prune expired snapshots.',
        monthlyWasteUsd: estLiveCost.monthlyUsd,
        monthlyWasteInr: estLiveCost.monthlyInr,
      });
    }

    if (typeof l.avgCpuPct === 'number' && l.avgCpuPct < 5) {
      const savingsUsd = Number((estLiveCost.monthlyUsd * 0.5).toFixed(2));
      pushFinding({
        resourceAddress: l.address,
        provider: l.provider,
        resourceType: l.type,
        kind: 'Cost Waste',
        severity: 'Medium',
        detail: `Compute instance averages ${l.avgCpuPct.toFixed(1)}% CPU (<5% idle threshold) on SKU "${l.sku || 'unknown'}".`,
        recommendedFix: 'Right-size down by one SKU tier or schedule auto-stop outside business hours.',
        monthlyWasteUsd: savingsUsd,
        monthlyWasteInr: Math.round(savingsUsd * fx),
        liveSku: l.sku,
      });
    }

    if (
      (lowerType.includes('lb') || lowerType.includes('load_balancer')) &&
      typeof l.activeConnections === 'number' &&
      l.activeConnections === 0
    ) {
      pushFinding({
        resourceAddress: l.address,
        provider: l.provider,
        resourceType: l.type,
        kind: 'Cost Waste',
        severity: 'Medium',
        detail: 'Load balancer has 0 active targets/connections while billing fixed hourly LCU charges.',
        recommendedFix: 'Verify DNS records no longer point here and decommission the idle load balancer.',
        monthlyWasteUsd: estLiveCost.monthlyUsd,
        monthlyWasteInr: estLiveCost.monthlyInr,
      });
    }
  }

  for (const d of declared) {
    if (!liveMap.has(normalizeResourceKey(d))) {
      pushFinding({
        resourceAddress: d.address,
        provider: d.provider,
        resourceType: d.type,
        kind: 'Missing In Live',
        severity: 'Medium',
        detail: 'Declared in IaC repository but missing from live cloud export (manually deleted or unapplied plan).',
        recommendedFix: `Run \`terraform apply\` to reconcile or remove obsolete resource block "${d.address}".`,
        monthlyWasteUsd: 0,
        monthlyWasteInr: 0,
        declaredSku: d.sku,
      });
    }
  }

  const totalMonthlyWasteUsd = Number(
    findings.reduce((sum, f) => sum + f.monthlyWasteUsd, 0).toFixed(2),
  );
  const totalMonthlyWasteInr = Math.round(
    findings.reduce((sum, f) => sum + f.monthlyWasteInr, 0),
  );

  return {
    declaredCount: declared.length,
    liveCount: live.length,
    driftedCount: findings.filter((f) => f.kind === 'Configuration Drift').length,
    shadowCount: findings.filter((f) => f.kind === 'Unmanaged Shadow Resource').length,
    missingCount: findings.filter((f) => f.kind === 'Missing In Live').length,
    wasteCount: findings.filter((f) => f.kind === 'Cost Waste').length,
    totalMonthlyWasteUsd,
    totalMonthlyWasteInr,
    totalAnnualWasteInr: totalMonthlyWasteInr * 12,
    detectedIacFormat: declaredParsed.format,
    detectedLiveFormat: liveParsed.format,
    findings,
    declaredResources: declared,
    liveResources: live,
  };
}

export function buildIacDriftMarkdownReport(summary: IacAnalysisSummary): string {
  const lines = [
    '# IaC Drift & Cloud Cost Guard Report',
    '',
    `- **Declared IaC Format:** ${summary.detectedIacFormat} (${summary.declaredCount} resources)`,
    `- **Live Inventory Format:** ${summary.detectedLiveFormat} (${summary.liveCount} resources)`,
    `- **Total Findings:** ${summary.findings.length} (${summary.driftedCount} drift, ${summary.shadowCount} shadow, ${summary.wasteCount} waste, ${summary.missingCount} missing)`,
    `- **Estimated Monthly Savings:** $${summary.totalMonthlyWasteUsd.toFixed(2)}/mo (~₹${summary.totalMonthlyWasteInr.toLocaleString('en-IN')}/mo · ₹${summary.totalAnnualWasteInr.toLocaleString('en-IN')}/yr)`,
    '',
    '## Findings',
    '',
    '| Severity | Kind | Resource | Monthly Savings (INR) | Detail | Recommended Fix |',
    '|---|---|---|---|---|---|',
    ...summary.findings.map(
      (f) =>
        `| ${f.severity} | ${f.kind} | \`${f.resourceAddress}\` | ₹${f.monthlyWasteInr.toLocaleString('en-IN')} | ${f.detail.replace(/\|/g, '/')} | ${f.recommendedFix.replace(/\|/g, '/')} |`,
    ),
  ];
  return lines.join('\n');
}
