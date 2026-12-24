import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Fake OS keychain: "encrypt" prefixes so a test can prove the file on disk
// never holds plaintext, and `vi.hoisted` state flips the encryption-off path.
// The mock factory is hoisted above the imports, so the fake must be too.
const fakeCrypto = vi.hoisted(() => ({
  available: true,
  encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf-8'),
  decryptString: (buffer: Buffer) => {
    const decoded = buffer.toString('utf-8');
    if (!decoded.startsWith('enc:')) throw new Error('not encrypted');
    return decoded.slice(4);
  },
  isEncryptionAvailable: () => fakeCrypto.available,
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/nonexistent-userdata' },
  safeStorage: fakeCrypto,
}));

import {
  parseSecureTokenFile,
  isValidSecureTokenKey,
  getSecureToken,
  setSecureToken,
  deleteSecureToken,
} from './secureTokenStore';

let dir: string;
let file: string;

beforeEach(() => {
  fakeCrypto.available = true;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secure-tokens-'));
  file = path.join(dir, 'secure-tokens.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('isValidSecureTokenKey', () => {
  it('accepts the token keys the client uses', () => {
    expect(isValidSecureTokenKey('peervox_token')).toBe(true);
    expect(isValidSecureTokenKey('backspace_instances_user-1')).toBe(true);
    expect(isValidSecureTokenKey('backspace_instances')).toBe(true);
  });

  it('rejects keys that could name a path or a flag', () => {
    expect(isValidSecureTokenKey('../etc/passwd')).toBe(false);
    expect(isValidSecureTokenKey('')).toBe(false);
    expect(isValidSecureTokenKey(' has space')).toBe(false);
    expect(isValidSecureTokenKey(42)).toBe(false);
    expect(isValidSecureTokenKey('x'.repeat(129))).toBe(false);
  });
});

describe('parseSecureTokenFile', () => {
  it('reads a well-formed vault file', () => {
    expect(parseSecureTokenFile('{"version":1,"entries":{"peervox_token":"abc"}}')).toEqual({
      version: 1,
      entries: { peervox_token: 'abc' },
    });
  });

  it('reads malformed files as empty rather than throwing', () => {
    expect(parseSecureTokenFile('{"version":1,"entries":').entries).toEqual({});
    expect(parseSecureTokenFile('[]').entries).toEqual({});
    expect(parseSecureTokenFile('{"version":1,"entries":{"bad key":"x","ok":42}}').entries).toEqual({});
  });
});

describe('secure token round-trip', () => {
  it('stores, reads, and deletes without writing plaintext to disk', () => {
    expect(setSecureToken('peervox_token', 'jwt-123', file)).toBe(true);
    const onDisk = fs.readFileSync(file, 'utf-8');
    expect(onDisk).not.toContain('jwt-123');
    expect(onDisk).toContain(Buffer.from('enc:jwt-123').toString('base64'));
    expect(getSecureToken('peervox_token', file)).toBe('jwt-123');

    expect(deleteSecureToken('peervox_token', file)).toBe(true);
    expect(getSecureToken('peervox_token', file)).toBeNull();
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).entries).toEqual({});
  });

  it('keeps other entries when one is updated', () => {
    setSecureToken('peervox_token', 'home', file);
    setSecureToken('backspace_instances_u1', '{"https://x":1}', file);
    expect(getSecureToken('peervox_token', file)).toBe('home');
    expect(getSecureToken('backspace_instances_u1', file)).toBe('{"https://x":1}');
  });

  it('returns null for a missing key or file', () => {
    expect(getSecureToken('peervox_token', file)).toBeNull();
    setSecureToken('other', 'v', file);
    expect(getSecureToken('peervox_token', file)).toBeNull();
  });

  it('rejects invalid keys and oversized values', () => {
    expect(setSecureToken('../escape', 'v', file)).toBe(false);
    expect(setSecureToken('peervox_token', '')).toBe(false);
    expect(setSecureToken('peervox_token', 'x'.repeat(16_385))).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('drops an entry that no longer decrypts on the next write', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, entries: { peervox_token: 'not-encrypted' } }));
    expect(getSecureToken('peervox_token', file)).toBeNull();
    expect(setSecureToken('other', 'v', file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).entries).not.toHaveProperty('peervox_token');
  });
});

describe('encryption unavailable', () => {
  beforeEach(() => {
    fakeCrypto.available = false;
  });

  it('writes nothing and reads nothing', () => {
    expect(setSecureToken('peervox_token', 'jwt-123', file)).toBe(false);
    expect(getSecureToken('peervox_token', file)).toBeNull();
    expect(deleteSecureToken('peervox_token', file)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});
