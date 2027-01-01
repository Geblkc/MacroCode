import type { Session } from '@/types';
import type { PersistedSettings } from '@/store/settings';

/**
 * Parola şifreli cihaz yedeği.
 *
 * - PBKDF2-SHA256 (310k iterasyon) + AES-256-GCM (Web Crypto).
 * - Anahtarlar (API key'leri) yedeğe **hiç girmez**; yalnızca oturumlar ve
 *   hassas olmayan ayarlar taşınır.
 * - Format sürümlüdür; bilinmeyen sürüm/format reddedilir.
 */

export const BACKUP_FORMAT = 'macrocode-backup';
export const BACKUP_VERSION = 1;
const KDF_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export interface BackupPayload {
  sessions: Session[];
  settings: PersistedSettings | null;
  exportedAt: number;
}

export interface EncryptedBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: number;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto?.subtle;
  if (!c) throw new Error('crypto-unavailable');
  return c;
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: KDF_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export async function encryptBackup(
  payload: BackupPayload,
  password: string,
): Promise<EncryptedBackup> {
  if (!password) throw new Error('password-required');
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = await deriveKey(password, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext,
  );
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kdf: 'PBKDF2-SHA256',
    iterations: KDF_ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipher)),
    exportedAt: payload.exportedAt,
  };
}

export async function decryptBackup(raw: unknown, password: string): Promise<BackupPayload> {
  const data = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<EncryptedBackup>;
  if (!data || data.format !== BACKUP_FORMAT) throw new Error('invalid-format');
  if (data.version !== BACKUP_VERSION) throw new Error('unsupported-version');
  if (data.kdf !== 'PBKDF2-SHA256') throw new Error('unsupported-kdf');
  if (!data.salt || !data.iv || !data.ciphertext) throw new Error('invalid-format');
  const iterations = data.iterations ?? KDF_ITERATIONS;
  if (iterations < 100_000) throw new Error('invalid-kdf-iterations');

  const salt = fromBase64(data.salt);
  const iv = fromBase64(data.iv);
  const cipher = fromBase64(data.ciphertext);
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher);
  } catch {
    throw new Error('wrong-password');
  }
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as Partial<BackupPayload>;
  if (!parsed || !Array.isArray(parsed.sessions)) throw new Error('invalid-payload');
  return {
    sessions: parsed.sessions,
    settings: parsed.settings ?? null,
    exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : Date.now(),
  };
}
