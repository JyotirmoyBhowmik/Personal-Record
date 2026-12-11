/**
 * Merge D — Security Toolbox Browser-Only Engine (Zero Server Calls)
 *
 * Implements 8 offline/in-browser security & networking tools:
 *  1. CIDR & VLSM Calculator
 *  2. Subnet Overlap Checker
 *  3. JWT Decoder (no verification keys stored)
 *  4. Hash & Encoding Tools (Base64, Hex, URL, SHA-256 via WebCrypto)
 *  5. PEM, CSR & X.509 Certificate Decoder (pure-JS ASN.1 DER parser)
 *  6. Regex Tester
 *  7. Cron Expression Explainer (+ next 5 runs)
 *  8. Password Strength Checker
 */

// ---------------------------------------------------------------------------
// 1. CIDR & VLSM Calculator
// ---------------------------------------------------------------------------

export interface CidrDetails {
  cidr: string;
  network: string;
  broadcast: string;
  netmask: string;
  wildcardMask: string;
  firstHost: string;
  lastHost: string;
  totalAddresses: number;
  usableHosts: number;
  prefix: number;
  startInt: number;
  endInt: number;
}

export interface VlsmAllocation {
  name: string;
  requestedHosts: number;
  allocatedCidr: string;
  prefix: number;
  network: string;
  broadcast: string;
  firstHost: string;
  lastHost: string;
  usableHosts: number;
  wastedHosts: number;
}

export function intToIpv4(n: number): string {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

export function calculateCidr(input: string): CidrDetails | null {
  const m = input.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!m) return null;
  const octets = m.slice(1, 5).map(Number);
  const prefix = Number(m[5]);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255) || prefix < 0 || prefix > 32) {
    return null;
  }
  const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const wildcard = (~mask) >>> 0;
  const net = (ipInt & mask) >>> 0;
  const bcast = (net | wildcard) >>> 0;
  const totalAddresses = Math.pow(2, 32 - prefix);
  const usableHosts = prefix === 32 ? 1 : prefix === 31 ? 2 : Math.max(0, totalAddresses - 2);

  return {
    cidr: `${intToIpv4(net)}/${prefix}`,
    network: intToIpv4(net),
    broadcast: intToIpv4(bcast),
    netmask: intToIpv4(mask),
    wildcardMask: intToIpv4(wildcard),
    firstHost: prefix >= 31 ? intToIpv4(net) : intToIpv4((net + 1) >>> 0),
    lastHost: prefix >= 31 ? intToIpv4(bcast) : intToIpv4((bcast - 1) >>> 0),
    totalAddresses,
    usableHosts,
    prefix,
    startInt: net,
    endInt: bcast,
  };
}

export function allocateVlsm(
  baseCidr: string,
  requirements: Array<{ name: string; hosts: number }>,
): { allocations: VlsmAllocation[]; error?: string } {
  const base = calculateCidr(baseCidr);
  if (!base) return { allocations: [], error: 'Invalid base CIDR block.' };

  const sorted = [...requirements]
    .filter((r) => Number.isFinite(r.hosts) && r.hosts > 0)
    .sort((a, b) => b.hosts - a.hosts);

  const allocations: VlsmAllocation[] = [];
  let cursor = base.startInt;

  for (const req of sorted) {
    // Need hosts + 2 (network & broadcast) except /32 or /31
    const neededAddresses = req.hosts <= 1 ? 4 : req.hosts + 2;
    const hostBits = Math.ceil(Math.log2(neededAddresses));
    const prefix = Math.max(0, Math.min(30, 32 - hostBits));
    const blockSize = Math.pow(2, 32 - prefix);

    // Align cursor to block boundary
    if (cursor % blockSize !== 0) {
      cursor = cursor + (blockSize - (cursor % blockSize));
    }
    const end = cursor + blockSize - 1;
    if (end > base.endInt) {
      return {
        allocations,
        error: `Insufficient address space in ${base.cidr} for "${req.name}" (${req.hosts} hosts).`,
      };
    }

    const detail = calculateCidr(`${intToIpv4(cursor)}/${prefix}`);
    if (detail) {
      allocations.push({
        name: req.name || `Subnet ${allocations.length + 1}`,
        requestedHosts: req.hosts,
        allocatedCidr: detail.cidr,
        prefix,
        network: detail.network,
        broadcast: detail.broadcast,
        firstHost: detail.firstHost,
        lastHost: detail.lastHost,
        usableHosts: detail.usableHosts,
        wastedHosts: Math.max(0, detail.usableHosts - req.hosts),
      });
    }
    cursor = end + 1;
  }

  return { allocations };
}

// ---------------------------------------------------------------------------
// 2. Subnet Overlap Checker
// ---------------------------------------------------------------------------

export interface SubnetOverlapFinding {
  cidrA: string;
  cidrB: string;
  relationship: 'identical' | 'contains' | 'contained_by' | 'overlaps';
}

export function checkSubnetOverlaps(rawList: string): {
  parsed: CidrDetails[];
  invalid: string[];
  overlaps: SubnetOverlapFinding[];
} {
  const tokens = rawList
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const parsed: CidrDetails[] = [];
  const invalid: string[] = [];

  for (const tok of tokens) {
    const info = calculateCidr(tok);
    if (info) parsed.push(info);
    else invalid.push(tok);
  }

  const overlaps: SubnetOverlapFinding[] = [];
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const a = parsed[i];
      const b = parsed[j];
      const doesOverlap = a.startInt <= b.endInt && b.startInt <= a.endInt;
      if (!doesOverlap) continue;
      let relationship: SubnetOverlapFinding['relationship'] = 'overlaps';
      if (a.startInt === b.startInt && a.endInt === b.endInt) relationship = 'identical';
      else if (a.startInt <= b.startInt && a.endInt >= b.endInt) relationship = 'contains';
      else if (b.startInt <= a.startInt && b.endInt >= a.endInt) relationship = 'contained_by';
      overlaps.push({ cidrA: a.cidr, cidrB: b.cidr, relationship });
    }
  }

  return { parsed, invalid, overlaps };
}

// ---------------------------------------------------------------------------
// 3. JWT Decoder (No verification keys stored)
// ---------------------------------------------------------------------------

export interface DecodedJwtResult {
  validFormat: boolean;
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  signatureLengthBytes: number;
  algorithm: string;
  isExpired: boolean | null;
  expiresAtIso: string | null;
  issuedAtIso: string | null;
  warnings: string[];
  error?: string;
}

function base64UrlToBytes(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function decodeJwtToken(token: string, nowSec = Math.floor(Date.now() / 1000)): DecodedJwtResult {
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length < 2 || parts.length > 3) {
    return {
      validFormat: false,
      header: null,
      payload: null,
      signatureLengthBytes: 0,
      algorithm: 'unknown',
      isExpired: null,
      expiresAtIso: null,
      issuedAtIso: null,
      warnings: [],
      error: 'JWT must have 2 or 3 dot-separated segments.',
    };
  }

  try {
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(base64UrlToBytes(parts[0]))) as Record<string, unknown>;
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(parts[1]))) as Record<string, unknown>;
    const sigBytes = parts[2] ? base64UrlToBytes(parts[2]).length : 0;
    const alg = String(header.alg || 'none');
    const warnings: string[] = [];

    if (alg.toLowerCase() === 'none') {
      warnings.push('Algorithm is "none" — unsigned token.');
    }
    if (sigBytes === 0) {
      warnings.push('Token has no signature segment.');
    }

    const exp = typeof payload.exp === 'number' ? payload.exp : null;
    const iat = typeof payload.iat === 'number' ? payload.iat : null;
    const isExpired = exp !== null ? exp < nowSec : null;
    if (isExpired) {
      warnings.push('Token is expired based on exp claim.');
    }
    if (exp === null) {
      warnings.push('No exp (expiration) claim present.');
    }

    return {
      validFormat: true,
      header,
      payload,
      signatureLengthBytes: sigBytes,
      algorithm: alg,
      isExpired,
      expiresAtIso: exp !== null ? new Date(exp * 1000).toISOString() : null,
      issuedAtIso: iat !== null ? new Date(iat * 1000).toISOString() : null,
      warnings,
    };
  } catch (err) {
    return {
      validFormat: false,
      header: null,
      payload: null,
      signatureLengthBytes: 0,
      algorithm: 'unknown',
      isExpired: null,
      expiresAtIso: null,
      issuedAtIso: null,
      warnings: [],
      error: err instanceof Error ? err.message : 'Failed to decode JWT segments.',
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Hash & Encoding Tools (Base64, Hex, URL, SHA-256)
// ---------------------------------------------------------------------------

export function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function decodeBase64(b64: string): string {
  const clean = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean.padEnd(clean.length + ((4 - (clean.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeHex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function decodeHex(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new Error('Hex input must have an even number of hex characters.');
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeUrl(text: string): string {
  return encodeURIComponent(text);
}

export function decodeUrl(text: string): string {
  return decodeURIComponent(text);
}

export async function computeSha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// 5. PEM, CSR & X.509 Certificate Decoder (Pure-JS ASN.1 DER Parser)
// ---------------------------------------------------------------------------

interface Asn1Node {
  tag: number;
  headerLen: number;
  length: number;
  start: number;
  end: number;
  valueStart: number;
  children?: Asn1Node[];
}

const OID_NAMES: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '1.2.840.113549.1.9.1': 'emailAddress',
  '1.2.840.113549.1.1.1': 'RSA',
  '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
  '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
  '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
  '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
  '1.2.840.10045.2.1': 'EC',
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521',
  '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
  '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
  '1.3.101.112': 'Ed25519',
  '2.5.29.17': 'subjectAltName',
};

function parseAsn1Node(buf: Uint8Array, offset: number): Asn1Node {
  const tag = buf[offset];
  let lenByte = buf[offset + 1];
  let headerLen = 2;
  let length = 0;

  if ((lenByte & 0x80) === 0) {
    length = lenByte;
  } else {
    const numOctets = lenByte & 0x7f;
    headerLen = 2 + numOctets;
    for (let i = 0; i < numOctets; i++) {
      length = (length << 8) | buf[offset + 2 + i];
    }
  }

  const valueStart = offset + headerLen;
  const end = Math.min(buf.length, valueStart + length);
  const isConstructed = (tag & 0x20) !== 0;

  let children: Asn1Node[] | undefined;
  if (isConstructed) {
    children = [];
    let cursor = valueStart;
    while (cursor < end) {
      const child = parseAsn1Node(buf, cursor);
      children.push(child);
      if (child.end <= cursor) break;
      cursor = child.end;
    }
  }

  return { tag, headerLen, length, start: offset, end, valueStart, children };
}

function decodeOid(buf: Uint8Array, node: Asn1Node): string {
  const bytes = buf.slice(node.valueStart, node.end);
  if (bytes.length === 0) return '';
  const first = Math.floor(bytes[0] / 40);
  const second = bytes[0] % 40;
  const parts = [first, second];
  let val = 0;
  for (let i = 1; i < bytes.length; i++) {
    val = (val << 7) | (bytes[i] & 0x7f);
    if ((bytes[i] & 0x80) === 0) {
      parts.push(val);
      val = 0;
    }
  }
  return parts.join('.');
}

function decodeStringNode(buf: Uint8Array, node: Asn1Node): string {
  return new TextDecoder().decode(buf.slice(node.valueStart, node.end));
}

function decodeName(buf: Uint8Array, node: Asn1Node): string {
  if (!node.children) return '';
  const pairs: string[] = [];
  for (const rdn of node.children) {
    for (const atv of rdn.children ?? []) {
      const oidNode = atv.children?.[0];
      const valNode = atv.children?.[1];
      if (!oidNode || !valNode) continue;
      const oid = decodeOid(buf, oidNode);
      const label = OID_NAMES[oid] || oid;
      pairs.push(`${label}=${decodeStringNode(buf, valNode)}`);
    }
  }
  return pairs.join(', ');
}

function decodeAsn1Time(buf: Uint8Array, node: Asn1Node): string | null {
  const s = decodeStringNode(buf, node).trim();
  // UTCTime: YYMMDDHHMMSSZ
  if (node.tag === 0x17 && s.length >= 12) {
    const yy = Number(s.slice(0, 2));
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return `${year}-${s.slice(2, 4)}-${s.slice(4, 6)}T${s.slice(6, 8)}:${s.slice(8, 10)}:${s.slice(10, 12)}Z`;
  }
  // GeneralizedTime: YYYYMMDDHHMMSSZ
  if (node.tag === 0x18 && s.length >= 14) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}Z`;
  }
  return null;
}

function bytesToColonHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':')
    .toUpperCase();
}

function extractSansFromExtensions(buf: Uint8Array, extSeq: Asn1Node): string[] {
  const sans: string[] = [];
  for (const ext of extSeq.children ?? []) {
    const oidNode = ext.children?.[0];
    if (!oidNode) continue;
    if (decodeOid(buf, oidNode) !== '2.5.29.17') continue;
    const octNode = ext.children?.find((c) => c.tag === 0x04);
    if (!octNode) continue;
    const inner = parseAsn1Node(buf, octNode.valueStart);
    for (const gn of inner.children ?? []) {
      if (gn.tag === 0x82) {
        sans.push(`DNS:${decodeStringNode(buf, gn)}`);
      } else if (gn.tag === 0x87) {
        const ipBytes = buf.slice(gn.valueStart, gn.end);
        if (ipBytes.length === 4) {
          sans.push(`IP:${Array.from(ipBytes).join('.')}`);
        }
      }
    }
  }
  return sans;
}

export interface DecodedPemInfo {
  pemType: 'CERTIFICATE' | 'CERTIFICATE REQUEST' | 'PUBLIC KEY' | 'UNKNOWN';
  subject: string;
  issuer: string | null;
  serialHex: string | null;
  notBefore: string | null;
  notAfter: string | null;
  daysRemaining: number | null;
  signatureAlgorithm: string;
  publicKeyAlgorithm: string;
  publicKeyBits: number | null;
  sans: string[];
  sha256Fingerprint: string;
  derSizeBytes: number;
  error?: string;
}

export async function decodePemInput(pemText: string): Promise<DecodedPemInfo> {
  const match = pemText.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/);
  if (!match) {
    return {
      pemType: 'UNKNOWN',
      subject: '',
      issuer: null,
      serialHex: null,
      notBefore: null,
      notAfter: null,
      daysRemaining: null,
      signatureAlgorithm: 'unknown',
      publicKeyAlgorithm: 'unknown',
      publicKeyBits: null,
      sans: [],
      sha256Fingerprint: '',
      derSizeBytes: 0,
      error: 'No valid PEM block found (expected -----BEGIN CERTIFICATE----- or -----BEGIN CERTIFICATE REQUEST-----).',
    };
  }

  const label = match[1].trim();
  const b64 = match[2].replace(/\s+/g, '');
  const binary = atob(b64);
  const der = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
  const fpHex = await computeSha256Hex(der);
  const sha256Fingerprint = fpHex.match(/.{1,2}/g)?.join(':').toUpperCase() ?? fpHex;

  try {
    const root = parseAsn1Node(der, 0);
    if (label === 'CERTIFICATE') {
      const tbs = root.children?.[0];
      const sigAlgSeq = root.children?.[1];
      const sigOid = sigAlgSeq?.children?.[0] ? decodeOid(der, sigAlgSeq.children[0]) : '';
      const signatureAlgorithm = OID_NAMES[sigOid] || sigOid || 'unknown';

      const tbsChildren = tbs?.children ?? [];
      let cursor = 0;
      if (tbsChildren[0]?.tag === 0xa0) cursor = 1; // Explicit v3 version tag
      const serialNode = tbsChildren[cursor];
      const issuerNode = tbsChildren[cursor + 2];
      const validityNode = tbsChildren[cursor + 3];
      const subjectNode = tbsChildren[cursor + 4];
      const spkiNode = tbsChildren[cursor + 5];

      const serialHex = serialNode ? bytesToColonHex(der.slice(serialNode.valueStart, serialNode.end)) : null;
      const issuer = issuerNode ? decodeName(der, issuerNode) : null;
      const subject = subjectNode ? decodeName(der, subjectNode) : '';
      const notBefore = validityNode?.children?.[0] ? decodeAsn1Time(der, validityNode.children[0]) : null;
      const notAfter = validityNode?.children?.[1] ? decodeAsn1Time(der, validityNode.children[1]) : null;
      const daysRemaining = notAfter
        ? Math.floor((new Date(notAfter).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
        : null;

      let publicKeyAlgorithm = 'unknown';
      let publicKeyBits: number | null = null;
      if (spkiNode?.children) {
        const pkAlgOid = spkiNode.children[0]?.children?.[0]
          ? decodeOid(der, spkiNode.children[0].children[0])
          : '';
        const pkParamOid = spkiNode.children[0]?.children?.[1]?.tag === 0x06
          ? decodeOid(der, spkiNode.children[0].children[1])
          : '';
        publicKeyAlgorithm = pkParamOid && OID_NAMES[pkParamOid]
          ? `${OID_NAMES[pkAlgOid] || pkAlgOid} (${OID_NAMES[pkParamOid]})`
          : OID_NAMES[pkAlgOid] || pkAlgOid || 'unknown';
        const bitStr = spkiNode.children[1];
        if (bitStr) {
          publicKeyBits = Math.max(0, (bitStr.length - 1) * 8);
          if (OID_NAMES[pkAlgOid] === 'RSA') {
            // Standardize RSA bit length estimate
            if (publicKeyBits > 3500) publicKeyBits = 4096;
            else if (publicKeyBits > 1800) publicKeyBits = 2048;
            else if (publicKeyBits > 900) publicKeyBits = 1024;
          } else if (OID_NAMES[pkParamOid] === 'P-256') publicKeyBits = 256;
          else if (OID_NAMES[pkParamOid] === 'P-384') publicKeyBits = 384;
          else if (OID_NAMES[pkParamOid] === 'P-521') publicKeyBits = 521;
        }
      }

      const extWrapper = tbsChildren.find((c) => c.tag === 0xa3);
      const sans = extWrapper?.children?.[0] ? extractSansFromExtensions(der, extWrapper.children[0]) : [];

      return {
        pemType: 'CERTIFICATE',
        subject,
        issuer,
        serialHex,
        notBefore,
        notAfter,
        daysRemaining,
        signatureAlgorithm,
        publicKeyAlgorithm,
        publicKeyBits,
        sans,
        sha256Fingerprint,
        derSizeBytes: der.length,
      };
    }

    if (label === 'CERTIFICATE REQUEST' || label === 'NEW CERTIFICATE REQUEST') {
      const cri = root.children?.[0];
      const sigAlgSeq = root.children?.[1];
      const sigOid = sigAlgSeq?.children?.[0] ? decodeOid(der, sigAlgSeq.children[0]) : '';
      const subjectNode = cri?.children?.[1];
      const spkiNode = cri?.children?.[2];
      const pkAlgOid = spkiNode?.children?.[0]?.children?.[0]
        ? decodeOid(der, spkiNode.children[0].children[0])
        : '';

      return {
        pemType: 'CERTIFICATE REQUEST',
        subject: subjectNode ? decodeName(der, subjectNode) : '',
        issuer: null,
        serialHex: null,
        notBefore: null,
        notAfter: null,
        daysRemaining: null,
        signatureAlgorithm: OID_NAMES[sigOid] || sigOid || 'unknown',
        publicKeyAlgorithm: OID_NAMES[pkAlgOid] || pkAlgOid || 'unknown',
        publicKeyBits: spkiNode?.children?.[1] ? Math.max(0, (spkiNode.children[1].length - 1) * 8) : null,
        sans: [],
        sha256Fingerprint,
        derSizeBytes: der.length,
      };
    }

    return {
      pemType: label === 'PUBLIC KEY' ? 'PUBLIC KEY' : 'UNKNOWN',
      subject: label,
      issuer: null,
      serialHex: null,
      notBefore: null,
      notAfter: null,
      daysRemaining: null,
      signatureAlgorithm: 'n/a',
      publicKeyAlgorithm: label,
      publicKeyBits: null,
      sans: [],
      sha256Fingerprint,
      derSizeBytes: der.length,
    };
  } catch (err) {
    return {
      pemType: 'UNKNOWN',
      subject: '',
      issuer: null,
      serialHex: null,
      notBefore: null,
      notAfter: null,
      daysRemaining: null,
      signatureAlgorithm: 'unknown',
      publicKeyAlgorithm: 'unknown',
      publicKeyBits: null,
      sans: [],
      sha256Fingerprint,
      derSizeBytes: der.length,
      error: err instanceof Error ? err.message : 'Failed to parse ASN.1 DER structure.',
    };
  }
}

// ---------------------------------------------------------------------------
// 6. Regex Tester
// ---------------------------------------------------------------------------

export interface RegexMatchEntry {
  match: string;
  index: number;
  groups: string[];
}

export function testRegexPattern(
  pattern: string,
  flags: string,
  sampleText: string,
): { valid: boolean; matches: RegexMatchEntry[]; error?: string } {
  if (!pattern) return { valid: true, matches: [] };
  try {
    const cleanFlags = flags.replace(/[^gimsuy]/g, '');
    const effectiveFlags = cleanFlags.includes('g') ? cleanFlags : `${cleanFlags}g`;
    const re = new RegExp(pattern, effectiveFlags);
    const matches: RegexMatchEntry[] = [];
    let m: RegExpExecArray | null;
    let safety = 0;
    while ((m = re.exec(sampleText)) !== null && safety < 200) {
      safety += 1;
      matches.push({
        match: m[0],
        index: m.index,
        groups: m.slice(1).map((g) => g ?? ''),
      });
      if (m[0].length === 0) re.lastIndex += 1;
    }
    return { valid: true, matches };
  } catch (err) {
    return {
      valid: false,
      matches: [],
      error: err instanceof Error ? err.message : 'Invalid regular expression.',
    };
  }
}

// ---------------------------------------------------------------------------
// 7. Cron Expression Explainer (+ Next 5 Runs)
// ---------------------------------------------------------------------------

export interface CronExplanation {
  valid: boolean;
  summary: string;
  fields?: {
    minute: string;
    hour: string;
    dayOfMonth: string;
    month: string;
    dayOfWeek: string;
  };
  nextRunsUtc: string[];
  error?: string;
}

function expandCronField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const [rangePart, stepPart] = part.trim().split('/');
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;

    let start = min;
    let end = max;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [s, e] = rangePart.split('-').map(Number);
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < min || e > max || s > e) return null;
      start = s;
      end = e;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n) || n < min || n > max) return null;
      start = n;
      end = stepPart !== undefined ? max : n;
    }
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return Array.from(values).sort((a, b) => a - b);
}

const DOW_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function explainCronExpression(expr: string, fromDate = new Date()): CronExplanation {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    return {
      valid: false,
      summary: '',
      nextRunsUtc: [],
      error: 'Standard 5-field cron expression required: minute hour day-of-month month day-of-week.',
    };
  }

  const [minStr, hrStr, domStr, monStr, dowStr] = parts;
  const mins = expandCronField(minStr, 0, 59);
  const hrs = expandCronField(hrStr, 0, 23);
  const doms = expandCronField(domStr, 1, 31);
  const mons = expandCronField(monStr, 1, 12);
  const dowsRaw = expandCronField(dowStr.replace(/7/g, '0'), 0, 6);

  if (!mins || !hrs || !doms || !mons || !dowsRaw) {
    return {
      valid: false,
      summary: '',
      nextRunsUtc: [],
      error: 'One or more cron fields contain invalid numbers or ranges.',
    };
  }

  const timeDesc =
    minStr.startsWith('*/') && hrStr === '*'
      ? `Every ${minStr.slice(2)} minutes`
      : hrStr === '*' && minStr === '*'
        ? 'Every minute'
        : hrStr === '*'
          ? `At minute ${minStr} of every hour`
          : `At ${hrs.map((h) => String(h).padStart(2, '0')).join(', ')}:${mins.map((m) => String(m).padStart(2, '0')).join(', ')} UTC`;

  const domDesc = domStr === '*' ? '' : ` on day ${domStr} of the month`;
  const monDesc = monStr === '*' ? '' : ` in month ${monStr}`;
  const dowDesc =
    dowStr === '*'
      ? ''
      : ` on ${dowsRaw.map((d) => DOW_LABELS[d]).join(', ')}`;

  const summary = `${timeDesc}${domDesc}${monDesc}${dowDesc}.`;

  // Compute next 5 matching UTC minutes (bounded search up to 35 days)
  const minSet = new Set(mins);
  const hrSet = new Set(hrs);
  const domSet = new Set(doms);
  const monSet = new Set(mons);
  const dowSet = new Set(dowsRaw);

  const nextRunsUtc: string[] = [];
  const cursor = new Date(fromDate.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  const maxSteps = 60 * 24 * 35;
  for (let i = 0; i < maxSteps && nextRunsUtc.length < 5; i++) {
    const m = cursor.getUTCMinutes();
    const h = cursor.getUTCHours();
    const dom = cursor.getUTCDate();
    const mon = cursor.getUTCMonth() + 1;
    const dow = cursor.getUTCDay();
    if (minSet.has(m) && hrSet.has(h) && domSet.has(dom) && monSet.has(mon) && dowSet.has(dow)) {
      nextRunsUtc.push(cursor.toISOString().replace('.000Z', 'Z'));
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }

  return {
    valid: true,
    summary,
    fields: {
      minute: minStr,
      hour: hrStr,
      dayOfMonth: domStr,
      month: monStr,
      dayOfWeek: dowStr,
    },
    nextRunsUtc,
  };
}

// ---------------------------------------------------------------------------
// 8. Password Strength Checker
// ---------------------------------------------------------------------------

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  length: number;
  entropyBits: number;
  crackTimeEstimate: string;
  charsets: {
    lowercase: boolean;
    uppercase: boolean;
    digits: boolean;
    symbols: boolean;
  };
  warnings: string[];
}

const COMMON_WEAK_TOKENS = ['password', '123456', 'qwerty', 'admin', 'welcome', 'letmein', 'iloveyou', 'passw0rd'];

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const len = password.length;
  const lowercase = /[a-z]/.test(password);
  const uppercase = /[A-Z]/.test(password);
  const digits = /\d/.test(password);
  const symbols = /[^a-zA-Z0-9]/.test(password);

  let pool = 0;
  if (lowercase) pool += 26;
  if (uppercase) pool += 26;
  if (digits) pool += 10;
  if (symbols) pool += 33;

  const warnings: string[] = [];
  if (len < 12) warnings.push('Use at least 12 characters (16+ recommended for passphrases).');
  if (!uppercase || !lowercase) warnings.push('Mix uppercase and lowercase letters.');
  if (!digits) warnings.push('Add numbers.');
  if (!symbols) warnings.push('Add symbols or use a 4+ word random passphrase.');
  if (/(.)\1{2,}/.test(password)) warnings.push('Avoid repeated characters (e.g. "aaa").');
  if (COMMON_WEAK_TOKENS.some((t) => password.toLowerCase().includes(t))) {
    warnings.push('Contains a common password pattern or dictionary token.');
  }

  let entropyBits = len > 0 && pool > 0 ? Math.round(len * Math.log2(pool) * 10) / 10 : 0;
  if (warnings.some((w) => w.includes('common password'))) {
    entropyBits = Math.min(entropyBits, 24);
  }

  // Offline GPU cracking estimate at 10^10 guesses/sec
  const guesses = Math.pow(2, Math.min(entropyBits, 120));
  const seconds = guesses / 1e10;
  let crackTimeEstimate = 'Instant';
  if (seconds >= 3.154e10) crackTimeEstimate = 'Centuries+';
  else if (seconds >= 3.154e7) crackTimeEstimate = `${Math.round(seconds / 3.154e7)} years`;
  else if (seconds >= 86400) crackTimeEstimate = `${Math.round(seconds / 86400)} days`;
  else if (seconds >= 3600) crackTimeEstimate = `${Math.round(seconds / 3600)} hours`;
  else if (seconds >= 60) crackTimeEstimate = `${Math.round(seconds / 60)} minutes`;
  else if (seconds >= 1) crackTimeEstimate = `${Math.round(seconds)} seconds`;

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (entropyBits >= 80 && len >= 14) score = 4;
  else if (entropyBits >= 60 && len >= 12) score = 3;
  else if (entropyBits >= 42 && len >= 8) score = 2;
  else if (entropyBits >= 24) score = 1;

  const labels: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Very Weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very Strong',
  };

  return {
    score,
    label: labels[score],
    length: len,
    entropyBits,
    crackTimeEstimate,
    charsets: { lowercase, uppercase, digits, symbols },
    warnings,
  };
}
