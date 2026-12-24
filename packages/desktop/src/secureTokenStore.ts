import { app, safeStorage } from 'electron';
import path from 'path';
import fs from 'fs';

/**
 * The desktop app's vault for session tokens (home JWT and per-instance
 * cached tokens).
 *
 * Tokens used to sit in the renderer's `localStorage` — a plaintext LevelDB
 * under `userData` that any process able to read the profile, or any script
 * running in the page, could read. They now live in `userData/secure-tokens.json`
 * as base64 ciphertext produced by Electron's `safeStorage`: the macOS
 * Keychain, Windows DPAPI, or the Linux keyring (libsecret/kwallet). The
 * plaintext never touches disk; only the renderer, through IPC, ever sees a
 * decrypted value, and only in memory.
 *
 * When the OS offers no encryption (a Linux session without a keyring, say),
 * nothing is written here at all: the renderer keeps tokens in memory for the
 * session and the user signs in again next launch, rather than falling back
 * to the plaintext storage this module replaces.
 *
 * The renderer only ever names an entry by key. Keys and values are
 * validated here so the IPC surface cannot be turned into a general file or
 * secret store.
 */

export const SECURE_TOKEN_FILE_NAME = 'secure-tokens.json';

/** A key names one token: the home token, or a per-user instance cache. */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,127}$/;

/** JWTs and the JSON instance cache are small; anything larger is not a token. */
const MAX_VALUE_LENGTH = 16_384;

export function getSecureTokenPath(): string {
  return path.join(app.getPath('userData'), SECURE_TOKEN_FILE_NAME);
}

export function isValidSecureTokenKey(key: unknown): key is string {
  return typeof key === 'string' && KEY_PATTERN.test(key);
}

function isValidSecureTokenValue(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_VALUE_LENGTH;
}

export function isSecureStorageAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

interface SecureTokenFile {
  version: 1;
  entries: Record<string, string>;
}

/** Parses a vault file. Anything unexpected reads as empty, never throws. */
export function parseSecureTokenFile(raw: string): SecureTokenFile {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { version: 1, entries: {} };
    const entries = (parsed as { entries?: unknown }).entries;
    if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) {
      return { version: 1, entries: {} };
    }
    const clean: Record<string, string> = {};
    for (const [key, value] of Object.entries(entries as Record<string, unknown>)) {
      if (isValidSecureTokenKey(key) && typeof value === 'string' && value.length > 0) {
        clean[key] = value;
      }
    }
    return { version: 1, entries: clean };
  } catch {
    return { version: 1, entries: {} };
  }
}

function readEntries(filePath: string): Record<string, string> {
  try {
    return parseSecureTokenFile(fs.readFileSync(filePath, 'utf-8')).entries;
  } catch {
    return {};
  }
}

/**
 * Decrypts every entry, dropping ones that no longer decrypt (a keyring that
 * was reset, a truncated file). A write goes through this so a corrupt entry
 * is pruned rather than carried forward forever.
 */
function decryptEntries(entries: Record<string, string>): Record<string, string> {
  const plain: Record<string, string> = {};
  for (const [key, ciphertext] of Object.entries(entries)) {
    try {
      const value = safeStorage.decryptString(Buffer.from(ciphertext, 'base64'));
      if (isValidSecureTokenValue(value)) plain[key] = value;
    } catch {
      // Undecryptable: treat as absent.
    }
  }
  return plain;
}

function writeEntries(entries: Record<string, string>, filePath: string): void {
  const encrypted: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    encrypted[key] = safeStorage.encryptString(value).toString('base64');
  }
  const payload = JSON.stringify({ version: 1, entries: encrypted } satisfies SecureTokenFile);
  // Atomic: a crash mid-write leaves the previous vault intact.
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, payload, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Windows has no POSIX modes; the file inherits the profile's ACL.
  }
}

/** Returns the decrypted token for `key`, or null when absent or unavailable. */
export function getSecureToken(key: unknown, filePath: string = getSecureTokenPath()): string | null {
  if (!isValidSecureTokenKey(key) || !isSecureStorageAvailable()) return null;
  const ciphertext = readEntries(filePath)[key];
  if (!ciphertext) return null;
  try {
    const value = safeStorage.decryptString(Buffer.from(ciphertext, 'base64'));
    return isValidSecureTokenValue(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Stores `value` under `key`, encrypted. Returns false — and writes nothing —
 * when encryption is unavailable, the key/value is invalid, or the write
 * fails, so the caller can keep the token in memory only.
 */
export function setSecureToken(
  key: unknown,
  value: unknown,
  filePath: string = getSecureTokenPath(),
): boolean {
  if (!isValidSecureTokenKey(key) || !isValidSecureTokenValue(value)) return false;
  if (!isSecureStorageAvailable()) return false;
  try {
    const entries = decryptEntries(readEntries(filePath));
    entries[key] = value;
    writeEntries(entries, filePath);
    return true;
  } catch (err) {
    console.error('[secure-tokens] could not store token:', err);
    return false;
  }
}

/** Removes `key`. Returns false when encryption is unavailable or the key is invalid. */
export function deleteSecureToken(key: unknown, filePath: string = getSecureTokenPath()): boolean {
  if (!isValidSecureTokenKey(key) || !isSecureStorageAvailable()) return false;
  try {
    const entries = decryptEntries(readEntries(filePath));
    if (!(key in entries)) return true;
    delete entries[key];
    writeEntries(entries, filePath);
    return true;
  } catch (err) {
    console.error('[secure-tokens] could not delete token:', err);
    return false;
  }
}
