import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { canonicalizeRoute } from '../core/redirects';
import { isSensitiveModuleSlug } from './sensitive-modules';

import {
  COMMAND_PALETTE_ACTIONS,
  computeFuzzyMatchScore,
  parseNaturalSearchQuery,
  type ParsedSearchV2Query,
  type SearchV2Hit,
  type SearchV2TypeFilter,
} from './search-v2-shared';

export * from './search-v2-shared';

interface SearchTableSource {
  moduleId: string;
  moduleTitle: string;
  tableName: string;
  titleCol: string;
  subtitleCol: string;
  dateCol: string;
  routeBase: string;
  sensitive: boolean;
}

const SERVER_SEARCH_SOURCES: SearchTableSource[] = [
  {
    moduleId: 'assets-items',
    moduleTitle: 'Assets & Items',
    tableName: 'asset_items',
    titleCol: 'name',
    subtitleCol: "coalesce(brand, category, 'Asset')",
    dateCol: 'coalesce(warranty_expiry_date::text, updated_at::text)',
    routeBase: '/personal/home-things/assets-items',
    sensitive: false,
  },
  {
    moduleId: 'gst-invoice',
    moduleTitle: 'GST Invoice',
    tableName: 'gst_invoices',
    titleCol: "coalesce(invoice_number, 'Invoice') || ' — ' || coalesce(buyer_name, '')",
    subtitleCol: "coalesce(status, 'draft') || ' · ₹' || coalesce(total_amount::text, '0')",
    dateCol: 'coalesce(due_date::text, issue_date::text, updated_at::text)',
    routeBase: '/professional/business/gst-invoice',
    sensitive: false,
  },
  {
    moduleId: 'bills',
    moduleTitle: 'Bills & Subscriptions',
    tableName: 'subscriptions',
    titleCol: 'name',
    subtitleCol: "coalesce(billing_cycle, 'monthly') || ' · ₹' || coalesce(amount::text, '0')",
    dateCol: 'coalesce(next_due_date::text, updated_at::text)',
    routeBase: '/personal/money/bills',
    sensitive: false,
  },
  {
    moduleId: 'kitchen',
    moduleTitle: 'Kitchen & Pantry',
    tableName: 'kitchen_items',
    titleCol: 'name',
    subtitleCol: "coalesce(category, 'Pantry') || ' · qty ' || coalesce(quantity::text, '0')",
    dateCol: 'coalesce(expiry_date::text, updated_at::text)',
    routeBase: '/personal/kitchen-food/kitchen',
    sensitive: false,
  },
  {
    moduleId: 'knowledge-base',
    moduleTitle: 'Knowledge Base',
    tableName: 'kb_articles',
    titleCol: 'title',
    subtitleCol: "coalesce(category, 'Note') || ' · ' || left(coalesce(body_markdown, ''), 120)",
    dateCol: 'updated_at::text',
    routeBase: '/professional/productivity-knowledge/knowledge-base',
    sensitive: false,
  },
  {
    moduleId: 'work-journal',
    moduleTitle: 'Work Journal',
    tableName: 'work_journal_entries',
    titleCol: 'title',
    subtitleCol: "coalesce(entry_kind, 'daily') || ' · ' || left(coalesce(body, ''), 120)",
    dateCol: 'coalesce(entry_date::text, updated_at::text)',
    routeBase: '/professional/productivity-knowledge/work-journal',
    sensitive: false,
  },
  {
    moduleId: 'clients-projects',
    moduleTitle: 'Clients & Projects',
    tableName: 'business_clients',
    titleCol: 'client_name',
    subtitleCol: "coalesce(company, email, 'Client')",
    dateCol: 'updated_at::text',
    routeBase: '/professional/business/clients-projects',
    sensitive: false,
  },
  {
    moduleId: 'certifications-cpe',
    moduleTitle: 'Certifications & CPE',
    tableName: 'certifications_held',
    titleCol: 'name',
    subtitleCol: "coalesce(issuer, 'Issuer') || ' · ' || coalesce(status, 'active')",
    dateCol: 'coalesce(expiry_date::text, updated_at::text)',
    routeBase: '/professional/productivity-knowledge/certifications-cpe',
    sensitive: false,
  },
  {
    moduleId: 'insurance',
    moduleTitle: 'Insurance',
    tableName: 'insurance_policies',
    titleCol: "coalesce(insurer, 'Policy') || ' (' || coalesce(policy_type, 'other') || ')'",
    subtitleCol: "coalesce(status, 'active') || ' · renewal ' || coalesce(renewal_date::text, 'N/A')",
    dateCol: 'coalesce(renewal_date::text, updated_at::text)',
    routeBase: '/personal/money/insurance',
    sensitive: true,
  },
  {
    moduleId: 'business-expenses',
    moduleTitle: 'Business Expenses',
    tableName: 'business_expenses',
    titleCol: "coalesce(vendor, 'Vendor') || ' — ' || coalesce(category, 'Expense')",
    subtitleCol: "'₹' || coalesce(amount_inr::text, '0') || ' · ' || coalesce(status, 'recorded')",
    dateCol: 'coalesce(expense_date::text, updated_at::text)',
    routeBase: '/professional/business/business-expenses',
    sensitive: true,
  },
  {
    moduleId: 'risk-compliance',
    moduleTitle: 'Risk & Compliance',
    tableName: 'risk_register_items',
    titleCol: 'title',
    subtitleCol: "coalesce(category, 'Risk') || ' · score ' || coalesce(risk_score::text, '0')",
    dateCol: 'coalesce(review_due_date::text, updated_at::text)',
    routeBase: '/professional/network-security/risk-compliance',
    sensitive: true,
  },
  {
    moduleId: 'vault',
    moduleTitle: 'Vault & Documents',
    tableName: 'vault_documents',
    titleCol: 'title',
    subtitleCol: "coalesce(doc_category, 'Document') || ' · exp ' || coalesce(expiry_date::text, 'none')",
    dateCol: 'coalesce(expiry_date::text, updated_at::text)',
    routeBase: '/personal/vault-health/vault',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Plans',
    tableName: 'relocation_plans',
    titleCol: 'title',
    subtitleCol: "coalesce(origin_city, '') || ' → ' || coalesce(dest_city, '') || ' · ' || coalesce(status, 'planning')",
    dateCol: 'coalesce(joining_date::text, move_out_date::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Tasks',
    tableName: 'relocation_tasks',
    titleCol: 'title',
    subtitleCol: "'Phase ' || coalesce(phase::text, '0') || ' · ' || coalesce(status, 'todo') || ' · ' || coalesce(owner, 'me')",
    dateCol: 'coalesce(due_date::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation?tab=playbook',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Costs',
    tableName: 'relocation_costs',
    titleCol: 'item',
    subtitleCol: "coalesce(category, 'other') || ' · ₹' || coalesce(actual::text, estimate::text, '0') || ' · ' || coalesce(claim_status, 'not_applicable')",
    dateCol: 'coalesce(claim_deadline::text, paid_on::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation?tab=costs',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Mover Quotes',
    tableName: 'relocation_mover_quotes',
    titleCol: 'company',
    subtitleCol: "'Mover Quote · ₹' || coalesce(base_price::text, '0') || ' · ' || coalesce(status, 'shortlisted')",
    dateCol: 'updated_at::text',
    routeBase: '/personal/life-events/relocation?tab=move',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Housing',
    tableName: 'relocation_housing_listings',
    titleCol: 'title',
    subtitleCol: "coalesce(locality, '') || ' · ₹' || coalesce(monthly_rent::text, '0') || '/mo · ' || coalesce(stage, 'shortlist')",
    dateCol: 'coalesce(visit_date::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation?tab=housing',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Address & KYC',
    tableName: 'relocation_kyc_entries',
    titleCol: 'entity_name',
    subtitleCol: "coalesce(category, 'other') || ' · ' || coalesce(status, 'not_started')",
    dateCol: 'coalesce(due_date::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation?tab=settle-in',
    sensitive: true,
  },
  {
    moduleId: 'relocation',
    moduleTitle: 'Relocation Access Requests',
    tableName: 'relocation_access_requests',
    titleCol: 'system_name',
    subtitleCol: "coalesce(category, 'other') || ' · ' || coalesce(status, 'requested')",
    dateCol: 'coalesce(sla_due_date::text, requested_on::text, updated_at::text)',
    routeBase: '/personal/life-events/relocation?tab=joining',
    sensitive: true,
  },
];

export async function executeServerSearchV2(params: {
  rawQuery: string;
  module?: string | null;
  type?: SearchV2TypeFilter;
  tag?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  limit?: number;
  level2Unlocked: boolean;
  now?: Date;
}): Promise<{
  parsed: ParsedSearchV2Query;
  hits: SearchV2Hit[];
  actions: SearchV2Hit[];
  totalHits: number;
  lockedPlaceholderCount: number;
}> {
  await ensureDatabaseMigrated();
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 60);
  const parsed = parseNaturalSearchQuery(params.rawQuery, {
    module: params.module,
    type: params.type,
    tag: params.tag,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    now: params.now,
  });

  const hits: SearchV2Hit[] = [];
  const actions: SearchV2Hit[] = [];
  let lockedPlaceholderCount = 0;

  // 1. Match Command Palette actions (unless filtered strictly to records/modules)
  if (parsed.typeFilter === 'all' || parsed.typeFilter === 'action') {
    for (const act of COMMAND_PALETTE_ACTIONS) {
      if (parsed.moduleFilter && act.moduleId !== parsed.moduleFilter) continue;
      const haystack = `${act.title} ${act.subtitle} ${act.keywords.join(' ')}`;
      const score = parsed.cleanQuery ? computeFuzzyMatchScore(parsed.cleanQuery, haystack) : 40;
      if (parsed.cleanQuery && score < 50) continue;
      actions.push({
        uid: `action:${act.id}`,
        kind: 'action',
        moduleId: act.moduleId,
        moduleTitle: 'Command Action',
        recordId: act.id,
        title: act.title,
        subtitle: act.subtitle,
        preview: act.subtitle,
        route: canonicalizeRoute(act.route),
        tags: [],
        score,
        actionId: act.id,
      });
    }
    actions.sort((a, b) => b.score - a.score);
  }

  // 2. Natural query specialized Postgres lookups
  if (parsed.typeFilter === 'all' || parsed.typeFilter === 'record') {
    if (parsed.intent === 'warranties_expiring') {
      const res = await executeSql<{
        id: string;
        name: string;
        brand: string | null;
        warranty_expiry_date: string;
        tags: string[];
      }>(
        `select id::text, name, brand, warranty_expiry_date::text, coalesce(tags, '{}'::text[]) as tags
         from asset_items
         where archived_at is null
           and warranty_expiry_date is not null
           and warranty_expiry_date >= $1::date
           and warranty_expiry_date <= $2::date
         order by warranty_expiry_date asc
         limit $3`,
        [parsed.dateFrom, parsed.dateTo, limit],
      );
      for (const r of res.rows) {
        hits.push({
          uid: `record:assets-items:${r.id}`,
          kind: 'record',
          moduleId: 'assets-items',
          moduleTitle: 'Assets & Items',
          recordId: r.id,
          title: r.name,
          subtitle: `Warranty expires ${r.warranty_expiry_date}${r.brand ? ` · ${r.brand}` : ''}`,
          preview: `Warranty expiry date: ${r.warranty_expiry_date}. Brand: ${r.brand ?? 'Unspecified'}.`,
          route: `/personal/home-things/assets-items?record=${r.id}`,
          date: r.warranty_expiry_date,
          tags: Array.isArray(r.tags) ? r.tags : [],
          score: 98,
        });
      }
    } else if (parsed.intent === 'unpaid_invoices') {
      const res = await executeSql<{
        id: string;
        invoice_number: string;
        buyer_name: string;
        total_amount: string;
        status: string;
        due_date: string | null;
        tags: string[];
      }>(
        `select id::text, invoice_number, buyer_name, total_amount::text, status, due_date::text, coalesce(tags, '{}'::text[]) as tags
         from gst_invoices
         where archived_at is null and status in ('draft', 'sent', 'overdue', 'unpaid', 'partial')
         order by due_date asc nulls last
         limit $1`,
        [limit],
      );
      for (const r of res.rows) {
        hits.push({
          uid: `record:gst-invoice:${r.id}`,
          kind: 'record',
          moduleId: 'gst-invoice',
          moduleTitle: 'GST Invoice',
          recordId: r.id,
          title: `${r.invoice_number} — ${r.buyer_name}`,
          subtitle: `${r.status.toUpperCase()} · ₹${Number(r.total_amount || 0).toLocaleString('en-IN')}`,
          preview: `Invoice ${r.invoice_number} for ${r.buyer_name}. Status: ${r.status}. Due: ${r.due_date ?? 'N/A'}.`,
          route: `/professional/business/gst-invoice?record=${r.id}`,
          date: r.due_date,
          tags: Array.isArray(r.tags) ? r.tags : [],
          score: 98,
        });
      }
    } else if (parsed.intent === 'expiring_documents') {
      const res = await executeSql<{
        id: string;
        title: string;
        doc_category: string;
        expiry_date: string;
        tags: string[];
      }>(
        `select id::text, title, doc_category, expiry_date::text, coalesce(tags, '{}'::text[]) as tags
         from vault_documents
         where archived_at is null and expiry_date is not null and expiry_date <= $1::date
         order by expiry_date asc
         limit $2`,
        [parsed.dateTo, limit],
      );
      for (const r of res.rows) {
        if (!params.level2Unlocked) {
          lockedPlaceholderCount += 1;
          hits.push({
            uid: `locked:vault:${r.id}`,
            kind: 'record',
            moduleId: 'vault',
            moduleTitle: 'Vault & Documents',
            recordId: r.id,
            title: 'Level 2 locked — Sensitive document match',
            subtitle: 'Unlock Level 2 to view expiring document details',
            preview: 'Sensitive record hidden while Level 2 is locked.',
            route: '/personal/vault-health/vault',
            date: null,
            tags: [],
            score: 90,
            locked: true,
          });
        } else {
          hits.push({
            uid: `record:vault:${r.id}`,
            kind: 'record',
            moduleId: 'vault',
            moduleTitle: 'Vault & Documents',
            recordId: r.id,
            title: r.title,
            subtitle: `${r.doc_category} · expires ${r.expiry_date}`,
            preview: `Vault document (${r.doc_category}) expiring on ${r.expiry_date}.`,
            route: `/personal/vault-health/vault?record=${r.id}`,
            date: r.expiry_date,
            tags: Array.isArray(r.tags) ? r.tags : [],
            score: 96,
          });
        }
      }
    } else if (parsed.intent === 'upcoming_bills') {
      const res = await executeSql<{
        id: string;
        name: string;
        amount: string;
        next_due_date: string | null;
        tags: string[];
      }>(
        `select id::text, name, amount::text, next_due_date::text, coalesce(tags, '{}'::text[]) as tags
         from subscriptions
         where archived_at is null and status = 'active'
         order by next_due_date asc nulls last
         limit $1`,
        [limit],
      );
      for (const r of res.rows) {
        hits.push({
          uid: `record:bills:${r.id}`,
          kind: 'record',
          moduleId: 'bills',
          moduleTitle: 'Bills & Subscriptions',
          recordId: r.id,
          title: r.name,
          subtitle: `₹${Number(r.amount || 0).toLocaleString('en-IN')} · due ${r.next_due_date ?? 'N/A'}`,
          preview: `Active subscription/bill: ${r.name}. Next due: ${r.next_due_date ?? 'N/A'}.`,
          route: `/personal/money/bills?record=${r.id}`,
          date: r.next_due_date,
          tags: Array.isArray(r.tags) ? r.tags : [],
          score: 95,
        });
      }
    } else if (parsed.intent === 'low_stock') {
      const res = await executeSql<{
        id: string;
        name: string;
        quantity: string;
        min_threshold: string;
        expiry_date: string | null;
        tags: string[];
      }>(
        `select id::text, name, quantity::text, min_threshold::text, expiry_date::text, coalesce(tags, '{}'::text[]) as tags
         from kitchen_items
         where archived_at is null and (quantity <= min_threshold or (expiry_date is not null and expiry_date <= current_date + interval '7 days'))
         order by expiry_date asc nulls last
         limit $1`,
        [limit],
      );
      for (const r of res.rows) {
        hits.push({
          uid: `record:kitchen:${r.id}`,
          kind: 'record',
          moduleId: 'kitchen',
          moduleTitle: 'Kitchen & Pantry',
          recordId: r.id,
          title: r.name,
          subtitle: `Qty ${r.quantity} (min ${r.min_threshold})${r.expiry_date ? ` · exp ${r.expiry_date}` : ''}`,
          preview: `Pantry item ${r.name}: quantity ${r.quantity}, threshold ${r.min_threshold}.`,
          route: `/personal/kitchen-food/kitchen?record=${r.id}`,
          date: r.expiry_date,
          tags: Array.isArray(r.tags) ? r.tags : [],
          score: 95,
        });
      }
    } else if (parsed.intent === 'open_risks') {
      const res = await executeSql<{
        id: string;
        title: string;
        risk_score: number;
        status: string;
        review_due_date: string | null;
        tags: string[];
      }>(
        `select id::text, title, risk_score, status, review_due_date::text, coalesce(tags, '{}'::text[]) as tags
         from risk_register_items
         where archived_at is null and status in ('open', 'mitigating')
         order by risk_score desc
         limit $1`,
        [limit],
      );
      for (const r of res.rows) {
        if (!params.level2Unlocked) {
          lockedPlaceholderCount += 1;
          hits.push({
            uid: `locked:risk-compliance:${r.id}`,
            kind: 'record',
            moduleId: 'risk-compliance',
            moduleTitle: 'Risk & Compliance',
            recordId: r.id,
            title: 'Level 2 locked — Sensitive risk entry',
            subtitle: 'Unlock Level 2 to inspect risk register details',
            preview: 'Sensitive record hidden while Level 2 is locked.',
            route: '/professional/network-security/risk-compliance',
            date: null,
            tags: [],
            score: 90,
            locked: true,
          });
        } else {
          hits.push({
            uid: `record:risk-compliance:${r.id}`,
            kind: 'record',
            moduleId: 'risk-compliance',
            moduleTitle: 'Risk & Compliance',
            recordId: r.id,
            title: r.title,
            subtitle: `Score ${r.risk_score} · ${r.status}`,
            preview: `Risk score ${r.risk_score}/25 (${r.status}). Due: ${r.review_due_date ?? 'N/A'}.`,
            route: `/professional/network-security/risk-compliance?record=${r.id}`,
            date: r.review_due_date,
            tags: Array.isArray(r.tags) ? r.tags : [],
            score: 96,
          });
        }
      }
    } else if (parsed.intent === 'expiring_certs') {
      const res = await executeSql<{
        id: string;
        name: string;
        issuer: string;
        expiry_date: string | null;
        tags: string[];
      }>(
        `select id::text, name, issuer, expiry_date::text, coalesce(tags, '{}'::text[]) as tags
         from certifications_held
         where archived_at is null and expiry_date is not null and expiry_date <= current_date + interval '90 days'
         order by expiry_date asc
         limit $1`,
        [limit],
      );
      for (const r of res.rows) {
        hits.push({
          uid: `record:certifications-cpe:${r.id}`,
          kind: 'record',
          moduleId: 'certifications-cpe',
          moduleTitle: 'Certifications & CPE',
          recordId: r.id,
          title: r.name,
          subtitle: `${r.issuer} · expires ${r.expiry_date}`,
          preview: `Certification ${r.name} issued by ${r.issuer} expires on ${r.expiry_date}.`,
          route: `/professional/productivity-knowledge/certifications-cpe?record=${r.id}`,
          date: r.expiry_date,
          tags: Array.isArray(r.tags) ? r.tags : [],
          score: 95,
        });
      }
    } else if (parsed.cleanQuery || parsed.moduleFilter || parsed.tagFilter || parsed.dateFrom || parsed.dateTo) {
      // General typo-tolerant Postgres search across registered core tables
      const sources = SERVER_SEARCH_SOURCES.filter(
        (s) => !parsed.moduleFilter || s.moduleId === parsed.moduleFilter,
      );

      await Promise.all(
        sources.map(async (src) => {
          try {
            const rows = await executeSql<{
              id: string;
              title: string;
              subtitle: string;
              record_date: string | null;
              tags: string[];
            }>(
              `select id::text,
                      (${src.titleCol})::text as title,
                      (${src.subtitleCol})::text as subtitle,
                      (${src.dateCol})::text as record_date,
                      coalesce(tags, '{}'::text[]) as tags
               from ${src.tableName}
               where archived_at is null
               order by updated_at desc
               limit 60`,
            );

            for (const row of rows.rows) {
              const rowTags = Array.isArray(row.tags) ? row.tags.map((t) => String(t).toLowerCase()) : [];
              if (parsed.tagFilter && !rowTags.some((t) => t.includes(parsed.tagFilter!))) {
                continue;
              }
              const dateIso = row.record_date ? String(row.record_date).slice(0, 10) : null;
              if (parsed.dateFrom && (!dateIso || dateIso < parsed.dateFrom)) continue;
              if (parsed.dateTo && (!dateIso || dateIso > parsed.dateTo)) continue;

              const hay = `${row.title ?? ''} ${row.subtitle ?? ''} ${src.moduleTitle} ${rowTags.join(' ')}`;
              const score = parsed.cleanQuery ? computeFuzzyMatchScore(parsed.cleanQuery, hay) : 55;
              if (parsed.cleanQuery && score < 48) continue;

              const isSensitive = src.sensitive || isSensitiveModuleSlug(src.moduleId);
              if (isSensitive && !params.level2Unlocked) {
                lockedPlaceholderCount += 1;
                hits.push({
                  uid: `locked:${src.moduleId}:${row.id}`,
                  kind: 'record',
                  moduleId: src.moduleId,
                  moduleTitle: src.moduleTitle,
                  recordId: row.id,
                  title: `Level 2 locked — ${src.moduleTitle} match`,
                  subtitle: 'Unlock Level 2 to reveal sensitive record title and preview',
                  preview: `A matching record exists in ${src.moduleTitle}. Unlock Level 2 to inspect it.`,
                  route: src.routeBase,
                  date: null,
                  tags: [],
                  score: Math.max(45, score - 5),
                  locked: true,
                });
              } else {
                hits.push({
                  uid: `record:${src.moduleId}:${row.id}`,
                  kind: 'record',
                  moduleId: src.moduleId,
                  moduleTitle: src.moduleTitle,
                  recordId: row.id,
                  title: String(row.title || 'Untitled'),
                  subtitle: String(row.subtitle || src.moduleTitle),
                  preview: `${src.moduleTitle}: ${String(row.title || '')} — ${String(row.subtitle || '')}${dateIso ? ` (${dateIso})` : ''}`,
                  route: `${src.routeBase}?record=${row.id}`,
                  date: dateIso,
                  tags: rowTags,
                  score,
                });
              }
            }
          } catch {
            // Skip tables unavailable in minimal setups
          }
        }),
      );
    }
  }

  // Apply tag / date filtering to intent results too when explicitly supplied
  const filteredHits = hits
    .filter((h) => {
      if (h.locked) return true;
      if (parsed.tagFilter && !h.tags.some((t) => t.toLowerCase().includes(parsed.tagFilter!))) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    parsed,
    hits: filteredHits,
    actions: actions.slice(0, 8),
    totalHits: filteredHits.length + actions.slice(0, 8).length,
    lockedPlaceholderCount,
  };
}
