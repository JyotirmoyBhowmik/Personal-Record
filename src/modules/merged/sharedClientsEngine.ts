/**
 * Merge E — Shared Clients & Suppliers Engine
 *
 * Normalizes GSTIN, email, and phone keys for deterministic deduplication across
 * GST Invoice, Appointment Booking, and Inventory Tracker (suppliers), detects
 * ambiguous duplicate candidates for Merge Review, and builds merged client
 * payloads without data loss.
 */

export interface SharedClientRecord {
  id: string;
  clientName: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
  billingAddress?: string | null;
  clientRole?: 'client' | 'supplier' | 'both' | string;
  status?: string;
  sourceModules?: string[];
}

export interface DuplicateCandidateProposal {
  primaryId: string;
  duplicateId: string;
  matchReason: 'exact_gstin' | 'exact_email' | 'exact_phone' | 'same_name_ambiguous_contact';
  confidence: number;
  deterministic: boolean;
}

export function normalizeGstin(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/\s+/g, '').toUpperCase();
  return clean.length >= 10 ? clean : null;
}

export function normalizeEmail(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  return clean.includes('@') ? clean : null;
}

export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8) return null;
  return digits.slice(-10);
}

export function normalizeClientName(raw?: string | null): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|llp|inc|llc|corp|co)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Finds deterministic (GSTIN, email, phone) and ambiguous (normalized name)
 * duplicate pairs across a list of client/supplier records.
 */
export function detectClientDuplicates(clients: SharedClientRecord[]): DuplicateCandidateProposal[] {
  const proposals: DuplicateCandidateProposal[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < clients.length; i++) {
    for (let j = i + 1; j < clients.length; j++) {
      const a = clients[i];
      const b = clients[j];
      const pairKey = [a.id, b.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;

      const gA = normalizeGstin(a.gstin);
      const gB = normalizeGstin(b.gstin);
      if (gA && gB && gA === gB) {
        seenPairs.add(pairKey);
        proposals.push({
          primaryId: a.id,
          duplicateId: b.id,
          matchReason: 'exact_gstin',
          confidence: 1.0,
          deterministic: true,
        });
        continue;
      }

      const eA = normalizeEmail(a.email);
      const eB = normalizeEmail(b.email);
      if (eA && eB && eA === eB) {
        seenPairs.add(pairKey);
        proposals.push({
          primaryId: a.id,
          duplicateId: b.id,
          matchReason: 'exact_email',
          confidence: 0.98,
          deterministic: true,
        });
        continue;
      }

      const pA = normalizePhone(a.phone);
      const pB = normalizePhone(b.phone);
      if (pA && pB && pA === pB) {
        seenPairs.add(pairKey);
        proposals.push({
          primaryId: a.id,
          duplicateId: b.id,
          matchReason: 'exact_phone',
          confidence: 0.95,
          deterministic: true,
        });
        continue;
      }

      const nA = normalizeClientName(a.clientName);
      const nB = normalizeClientName(b.clientName);
      if (nA && nB && nA === nB) {
        seenPairs.add(pairKey);
        proposals.push({
          primaryId: a.id,
          duplicateId: b.id,
          matchReason: 'same_name_ambiguous_contact',
          confidence: 0.75,
          deterministic: false,
        });
      }
    }
  }

  return proposals;
}

/**
 * Merges two client records into one canonical payload, combining role
 * (`client` + `supplier` => `both`), sourceModules, and filling any missing
 * fields on the primary record from the duplicate.
 */
export function buildMergedClientPayload(
  primary: SharedClientRecord,
  duplicate: SharedClientRecord,
): Record<string, unknown> {
  const roleSet = new Set<string>([
    primary.clientRole || 'client',
    duplicate.clientRole || 'client',
  ]);
  const clientRole =
    roleSet.has('both') || (roleSet.has('client') && roleSet.has('supplier'))
      ? 'both'
      : roleSet.has('supplier')
        ? 'supplier'
        : 'client';

  const sourceModules = Array.from(
    new Set([...(primary.sourceModules ?? []), ...(duplicate.sourceModules ?? [])]),
  );

  const mergedGstin = primary.gstin || duplicate.gstin || null;
  const mergedEmail = primary.email || duplicate.email || null;
  const mergedPhone = primary.phone || duplicate.phone || null;

  return {
    clientName: primary.clientName || duplicate.clientName,
    company: primary.company || duplicate.company || null,
    email: mergedEmail,
    emailNormalized: normalizeEmail(mergedEmail),
    phone: mergedPhone,
    phoneNormalized: normalizePhone(mergedPhone),
    gstin: mergedGstin,
    gstinNormalized: normalizeGstin(mergedGstin),
    stateCode: primary.stateCode || duplicate.stateCode || null,
    billingAddress: primary.billingAddress || duplicate.billingAddress || null,
    clientRole,
    sourceModules,
  };
}
