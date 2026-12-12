export interface RegionDiagnosticResult {
  status: 'matched' | 'mismatch' | 'local' | 'unknown';
  neonRegion: string | null;
  neonCloudProvider: 'aws' | 'azure' | null;
  expectedVercelRegion: string | null;
  appRegion: string;
  isVercelRuntime: boolean;
  warning: string | null;
  suggestedVercelJsonRegions: string[] | null;
}

const NEON_TO_VERCEL_REGION: Record<string, string> = {
  'ap-southeast-1': 'sin1',
  'ap-southeast-2': 'syd1',
  'ap-northeast-1': 'hnd1',
  'ap-south-1': 'bom1',
  'us-east-1': 'iad1',
  'us-east-2': 'cle1',
  'us-west-2': 'pdx1',
  'eu-central-1': 'fra1',
  'eu-west-1': 'dub1',
  'eu-west-2': 'lhr1',
  'sa-east-1': 'gru1',
  eastus2: 'iad1',
  westus3: 'sfo1',
  germanywestcentral: 'fra1',
};

/**
 * Safely parses the cloud region from a PostgreSQL/Neon hostname without
 * ever storing, returning, or logging credentials or the connection string itself.
 */
export function parseNeonRegionFromDatabaseUrl(rawUrl?: string | null): {
  neonRegion: string | null;
  cloudProvider: 'aws' | 'azure' | null;
} {
  if (!rawUrl || !rawUrl.trim()) {
    return { neonRegion: null, cloudProvider: null };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.includes('@pglite.local')) {
    return { neonRegion: null, cloudProvider: null };
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    // Matches e.g. ep-xxx.ap-southeast-1.aws.neon.tech or ep-xxx.c-2.ap-southeast-1.aws.neon.tech
    const awsMatch = host.match(/\.([a-z]{2}-[a-z]+-\d+)\.aws\.neon\.tech$/);
    if (awsMatch?.[1]) {
      return { neonRegion: awsMatch[1], cloudProvider: 'aws' };
    }
    const azureMatch = host.match(/\.([a-z0-9]+)\.azure\.neon\.tech$/);
    if (azureMatch?.[1]) {
      return { neonRegion: azureMatch[1], cloudProvider: 'azure' };
    }
    return { neonRegion: null, cloudProvider: null };
  } catch {
    return { neonRegion: null, cloudProvider: null };
  }
}

export function mapNeonRegionToVercelRegion(neonRegion: string | null): string | null {
  if (!neonRegion) return null;
  const normalized = neonRegion.toLowerCase().replace(/^(aws|azure)-/, '');
  return NEON_TO_VERCEL_REGION[normalized] ?? null;
}

export function diagnoseDatabaseAndAppRegions(options?: {
  databaseUrl?: string | null;
  vercelRegion?: string | null;
  isVercelRuntime?: boolean;
  configuredVercelRegions?: string[];
}): RegionDiagnosticResult {
  const dbUrl =
    options?.databaseUrl ??
    process.env.DATABASE_URL_POOLED ??
    process.env.DATABASE_URL ??
    process.env.POSTGRES_URL ??
    null;

  const isVercelRuntime =
    options?.isVercelRuntime ?? Boolean(process.env.VERCEL === '1' || process.env.VERCEL_ENV);

  const rawAppRegion = options?.vercelRegion ?? process.env.VERCEL_REGION?.trim() ?? '';
  const appRegion = rawAppRegion || (isVercelRuntime ? 'unknown' : 'local');

  const { neonRegion, cloudProvider } = parseNeonRegionFromDatabaseUrl(dbUrl);
  const expectedVercelRegion = mapNeonRegionToVercelRegion(neonRegion);
  const suggestedVercelJsonRegions = expectedVercelRegion ? [expectedVercelRegion] : null;

  if (!isVercelRuntime && !rawAppRegion) {
    // Check whether vercel.json targets a mismatched region when known locally
    const configured = options?.configuredVercelRegions;
    if (configured && expectedVercelRegion && !configured.includes(expectedVercelRegion)) {
      return {
        status: 'mismatch',
        neonRegion,
        neonCloudProvider: cloudProvider,
        expectedVercelRegion,
        appRegion: configured.join(','),
        isVercelRuntime: false,
        warning: `Configured vercel.json region (${configured.join(',')}) does not match Neon region (${neonRegion} → ${expectedVercelRegion}).`,
        suggestedVercelJsonRegions,
      };
    }
    return {
      status: 'local',
      neonRegion,
      neonCloudProvider: cloudProvider,
      expectedVercelRegion,
      appRegion: 'local',
      isVercelRuntime: false,
      warning: null,
      suggestedVercelJsonRegions,
    };
  }

  if (!expectedVercelRegion || appRegion === 'unknown') {
    return {
      status: 'unknown',
      neonRegion,
      neonCloudProvider: cloudProvider,
      expectedVercelRegion,
      appRegion,
      isVercelRuntime,
      warning: neonRegion
        ? `Unable to verify Vercel runtime region (${appRegion}) against Neon region (${neonRegion}).`
        : 'Unable to determine Neon database region from host.',
      suggestedVercelJsonRegions,
    };
  }

  if (appRegion.toLowerCase() === expectedVercelRegion.toLowerCase()) {
    return {
      status: 'matched',
      neonRegion,
      neonCloudProvider: cloudProvider,
      expectedVercelRegion,
      appRegion,
      isVercelRuntime,
      warning: null,
      suggestedVercelJsonRegions,
    };
  }

  return {
    status: 'mismatch',
    neonRegion,
    neonCloudProvider: cloudProvider,
    expectedVercelRegion,
    appRegion,
    isVercelRuntime,
    warning: `Region mismatch: Vercel function running in "${appRegion}" while Neon DB is in "${neonRegion}" (expected Vercel region "${expectedVercelRegion}"). Expect elevated cross-region DB latency.`,
    suggestedVercelJsonRegions,
  };
}
