// Client-side Web Crypto utilities (AES-GCM 256-bit with PBKDF2-SHA256, 310,000 iterations)

export const PBKDF2_ITERATIONS = 310_000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export async function encryptString(
  plaintext: string,
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<EncryptedEnvelope> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Passphrase must be at least 4 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded,
  );
  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptString(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ciphertext = fromBase64(envelope.ciphertext);
  const iterations =
    typeof envelope.iter === 'number' && envelope.iter >= 10_000
      ? envelope.iter
      : PBKDF2_ITERATIONS;
  const key = await deriveKey(passphrase, salt, iterations);
  try {
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error('Decryption failed. Check your passphrase.');
  }
}

/**
 * Encrypts binary file attachments in the browser with AES-256-GCM (PBKDF2 310,000 iterations)
 * before uploading ciphertext to /api/attachments.
 */
export async function encryptBinaryAttachment(
  bytes: Uint8Array,
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<{
  ciphertextBytes: Uint8Array;
  ciphertextBase64: string;
  iv: string;
  salt: string;
  iter: number;
}> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Vault passphrase must be at least 4 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    bytes as BufferSource,
  );
  const ciphertextBytes = new Uint8Array(cipherBuffer);
  return {
    ciphertextBytes,
    ciphertextBase64: toBase64(ciphertextBytes),
    iv: toBase64(iv),
    salt: toBase64(salt),
    iter: iterations,
  };
}

export async function decryptBinaryAttachment(
  input: {
    ciphertextBytes?: Uint8Array;
    ciphertextBase64?: string;
    iv: string;
    salt: string;
    iter?: number;
  },
  passphrase: string,
): Promise<Uint8Array> {
  const salt = fromBase64(input.salt);
  const iv = fromBase64(input.iv);
  const cipher =
    input.ciphertextBytes ?? (input.ciphertextBase64 ? fromBase64(input.ciphertextBase64) : null);
  if (!cipher) {
    throw new Error('Missing encrypted attachment bytes.');
  }
  const iterations =
    typeof input.iter === 'number' && input.iter >= 10_000 ? input.iter : PBKDF2_ITERATIONS;
  const key = await deriveKey(passphrase, salt, iterations);
  try {
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipher as BufferSource,
    );
    return new Uint8Array(plainBuffer);
  } catch {
    throw new Error('Attachment decryption failed. Check your vault passphrase.');
  }
}

export async function hashPin(
  pin: string,
  saltHex?: string,
): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? fromBase64(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 120_000,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  return {
    hash: toBase64(new Uint8Array(bits)),
    salt: toBase64(salt),
  };
}

export async function verifyPin(
  pin: string,
  storedHash: string,
  storedSalt: string,
): Promise<boolean> {
  const { hash } = await hashPin(pin, storedSalt);
  if (hash.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) {
    diff |= hash.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}
