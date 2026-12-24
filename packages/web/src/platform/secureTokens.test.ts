import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  __resetSecureTokensForTests,
  deleteSecureToken,
  getSecureToken,
  getSecureTokenSync,
  HOME_TOKEN_KEY,
  hydrateSecureTokens,
  LEGACY_HOME_TOKEN_KEY,
  setSecureToken,
} from './secureTokens';

/** A fake main-process vault: in-memory map, encrypted-at-rest semantics. */
function installVaultBridge(available = true) {
  const vault = new Map<string, string>();
  const bridge = {
    getSecureToken: vi.fn(async (key: string) => vault.get(key) ?? null),
    setSecureToken: vi.fn(async (key: string, value: string) => {
      if (!available) return false;
      vault.set(key, value);
      return true;
    }),
    deleteSecureToken: vi.fn(async (key: string) => {
      if (!available) return false;
      vault.delete(key);
      return true;
    }),
    isSecureTokenStorageAvailable: vi.fn(async () => available),
  };
  Object.defineProperty(window, 'backspace', { value: bridge, configurable: true, writable: true });
  return { vault, bridge };
}

function uninstallBridge() {
  // @ts-expect-error test cleanup
  delete window.backspace;
}

beforeEach(() => {
  __resetSecureTokensForTests();
  localStorage.clear();
  uninstallBridge();
});

afterEach(() => {
  uninstallBridge();
  __resetSecureTokensForTests();
});

describe('browser mode', () => {
  it('round-trips through localStorage synchronously', async () => {
    await setSecureToken(HOME_TOKEN_KEY, 'jwt-1');
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('jwt-1');
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBe('jwt-1');
    expect(await getSecureToken(HOME_TOKEN_KEY)).toBe('jwt-1');

    await deleteSecureToken(HOME_TOKEN_KEY);
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBeNull();
  });
});

describe('home-token rename (backspace_token → peervox_token)', () => {
  it('browser: sync read falls back to the old key, async read migrates it', async () => {
    localStorage.setItem(LEGACY_HOME_TOKEN_KEY, 'old-jwt');
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('old-jwt');
    expect(await getSecureToken(HOME_TOKEN_KEY)).toBe('old-jwt');
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBe('old-jwt');
    expect(localStorage.getItem(LEGACY_HOME_TOKEN_KEY)).toBeNull();
  });

  it('Electron: a vault entry under the old key migrates on hydration', async () => {
    const { vault } = installVaultBridge();
    vault.set(LEGACY_HOME_TOKEN_KEY, 'old-jwt');

    expect(await hydrateSecureTokens()).toBe('old-jwt');
    expect(vault.get(HOME_TOKEN_KEY)).toBe('old-jwt');
    expect(vault.has(LEGACY_HOME_TOKEN_KEY)).toBe(false);
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('old-jwt');
  });

  it('deleting the home token also removes the pre-rename key', async () => {
    const { vault } = installVaultBridge();
    await hydrateSecureTokens();
    vault.set(LEGACY_HOME_TOKEN_KEY, 'old-jwt');
    localStorage.setItem(LEGACY_HOME_TOKEN_KEY, 'old-jwt');
    await deleteSecureToken(HOME_TOKEN_KEY);
    expect(vault.has(LEGACY_HOME_TOKEN_KEY)).toBe(false);
    expect(localStorage.getItem(LEGACY_HOME_TOKEN_KEY)).toBeNull();
  });
});

describe('Electron with a vault', () => {
  it('hydrates the home token from the vault, not localStorage', async () => {
    const { vault } = installVaultBridge();
    vault.set(HOME_TOKEN_KEY, 'vault-jwt');
    localStorage.setItem(HOME_TOKEN_KEY, 'plaintext-legacy');

    expect(await hydrateSecureTokens()).toBe('vault-jwt');
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('vault-jwt');
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBeNull();
  });

  it('migrates a plaintext localStorage copy into the vault on first read', async () => {
    const { vault } = installVaultBridge();
    localStorage.setItem('backspace_instances_u1', '{"https://x.example":1}');

    expect(await getSecureToken('backspace_instances_u1')).toBe('{"https://x.example":1}');
    expect(vault.get('backspace_instances_u1')).toBe('{"https://x.example":1}');
    expect(localStorage.getItem('backspace_instances_u1')).toBeNull();
    // Second read comes from memory, without touching localStorage.
    expect(await getSecureToken('backspace_instances_u1')).toBe('{"https://x.example":1}');
  });

  it('keeps writes visible synchronously and deletes from the vault', async () => {
    const { vault } = installVaultBridge();
    await hydrateSecureTokens();
    const pending = setSecureToken(HOME_TOKEN_KEY, 'fresh');
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('fresh');
    await pending;
    expect(vault.get(HOME_TOKEN_KEY)).toBe('fresh');
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBeNull();

    await deleteSecureToken(HOME_TOKEN_KEY);
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBeNull();
    expect(vault.has(HOME_TOKEN_KEY)).toBe(false);
  });
});

describe('Electron without encryption', () => {
  it('keeps tokens in memory only and never writes a plaintext fallback', async () => {
    installVaultBridge(false);
    await hydrateSecureTokens();
    await setSecureToken(HOME_TOKEN_KEY, 'session-only');
    expect(getSecureTokenSync(HOME_TOKEN_KEY)).toBe('session-only');
    expect(localStorage.getItem(HOME_TOKEN_KEY)).toBeNull();

    // A legacy plaintext copy is not migrated when the vault refuses.
    localStorage.setItem('backspace_instances_u1', 'legacy');
    expect(await getSecureToken('backspace_instances_u1')).toBeNull();
    expect(localStorage.getItem('backspace_instances_u1')).toBe('legacy');
  });
});
