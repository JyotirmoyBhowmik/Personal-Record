import type { NotesEncryptedEnvelope } from './types';

export const NOTES_PBKDF2_ITERATIONS = 310_000 as const;
const VERIFIER_PLAINTEXT = 'PERSONAL_RECORD_NOTES_VAULT_V1_OK';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = NOTES_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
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
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptNotePayload<T>(
  payload: T,
  passphrase: string,
): Promise<NotesEncryptedEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('Vault passphrase must be at least 6 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, NOTES_PBKDF2_ITERATIONS);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));

  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded,
  );

  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: NOTES_PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptNotePayload<T>(
  envelope: NotesEncryptedEnvelope,
  passphrase: string,
): Promise<T> {
  if (!passphrase) {
    throw new Error('Vault passphrase is required to unlock sensitive entries.');
  }
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(passphrase, salt, envelope.iter || NOTES_PBKDF2_ITERATIONS);

  try {
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    const json = new TextDecoder().decode(plainBuffer);
    return JSON.parse(json) as T;
  } catch {
    throw new Error('Wrong vault passphrase or corrupted encrypted entry.');
  }
}

/**
 * Creates a stored verifier envelope (never stores the passphrase itself)
 * so unlocking can validate the passphrase immediately on first attempt.
 */
export async function createPassphraseVerifier(
  passphrase: string,
): Promise<NotesEncryptedEnvelope> {
  return encryptNotePayload({ check: VERIFIER_PLAINTEXT }, passphrase);
}

export async function checkPassphraseVerifier(
  verifier: NotesEncryptedEnvelope,
  candidatePassphrase: string,
): Promise<boolean> {
  try {
    const decoded = await decryptNotePayload<{ check: string }>(verifier, candidatePassphrase);
    return decoded?.check === VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}
