/**
 * Where session tokens live at rest.
 *
 * The home JWT (`peervox_token`, formerly `backspace_token`) and the
 * per-instance cached tokens (`backspace_instances_<userId>`) used to be
 * written to `localStorage` in plaintext. In a browser that is origin-partitioned, but in the Electron
 * desktop app `localStorage` is a plaintext LevelDB under `userData` — readable
 * by any process that can read the profile, and by any script that runs in
 * the page.
 *
 * In the desktop app the main process now holds the vault
 * (packages/desktop/src/secureTokenStore.ts, Electron `safeStorage` over the
 * OS keychain). This module is the renderer's half of that contract:
 *
 * - Electron with encryption available: values go to the vault over IPC and
 *   are cached in memory only. The sync readers (`getSecureTokenSync`) serve
 *   the memory cache; `hydrateSecureTokens` fills it at boot, before render.
 * - Electron without encryption (no keyring, an older build): memory only
 *   for the session — never a plaintext fallback.
 * - Browser: `localStorage`, exactly as before.
 *
 * The first secure read of a key migrates a plaintext `localStorage` copy
 * into the vault and removes it, so an upgrade purges the old storage on
 * first use instead of leaving it behind. The purge happens only after the
 * vault confirms the write.
 *
 * Writes update the memory cache (or, in a browser, `localStorage`)
 * synchronously and persist asynchronously, so synchronous readers — the
 * API client's token closure, `initSession` — never see a stale value while
 * the IPC write is in flight.
 */

export const HOME_TOKEN_KEY = 'peervox_token';
/** Pre-rename home-token key; migrated to `HOME_TOKEN_KEY` on first read. */
export const LEGACY_HOME_TOKEN_KEY = 'backspace_token';

type Mode = 'unknown' | 'browser' | 'electron-secure' | 'electron-session-only';

let mode: Mode = 'unknown';
const memory = new Map<string, string>();
let hydration: Promise<string | null> | null = null;

function hasVaultBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.backspace?.getSecureToken === 'function' &&
    typeof window.backspace?.setSecureToken === 'function' &&
    typeof window.backspace?.deleteSecureToken === 'function'
  );
}

function legacyLocalStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function legacyLocalStorageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Private mode / quota: nothing to purge.
  }
}

/**
 * Resolves the storage mode. In Electron the vault answers whether the OS
 * offers encryption; without it, tokens are session-only. Never throws.
 */
async function resolveMode(): Promise<Mode> {
  if (mode !== 'unknown') return mode;
  if (!hasVaultBridge()) {
    mode = 'browser';
    return mode;
  }
  try {
    mode = (await window.backspace!.isSecureTokenStorageAvailable?.()) === false
      ? 'electron-session-only'
      : 'electron-secure';
  } catch {
    mode = 'electron-session-only';
  }
  return mode;
}

/** `localStorage` read, falling back to the pre-rename home-token key. */
function browserRead(key: string): string | null {
  const value = legacyLocalStorageGet(key);
  if (value !== null) return value;
  return key === HOME_TOKEN_KEY ? legacyLocalStorageGet(LEGACY_HOME_TOKEN_KEY) : null;
}

/** Synchronous read: `localStorage` in a browser, the memory cache in Electron. */
export function getSecureTokenSync(key: string): string | null {
  if (mode === 'browser') return browserRead(key);
  if (mode === 'electron-secure' || mode === 'electron-session-only') return memory.get(key) ?? null;
  // Mode not resolved yet (a store initialised before boot hydration): the
  // browser fallback keeps web behaviour, and Electron boot gates render on
  // `hydrateSecureTokens`, so this only matters for non-boot code paths.
  return hasVaultBridge() ? null : browserRead(key);
}

/**
 * Moves a pre-rename home token (vault or plaintext `localStorage`) under
 * `HOME_TOKEN_KEY` and removes the old key. Returns the token, or null when
 * there is no legacy copy. Only called from the Electron-secure path.
 */
async function migrateLegacyHomeToken(): Promise<string | null> {
  try {
    const stored = await window.backspace!.getSecureToken!(LEGACY_HOME_TOKEN_KEY);
    if (stored !== null) {
      memory.set(HOME_TOKEN_KEY, stored);
      await persist(HOME_TOKEN_KEY, stored);
      await deleteFromVault(LEGACY_HOME_TOKEN_KEY);
      legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
      return stored;
    }
  } catch {
    // Fall through to the plaintext copy below.
  }
  const legacy = legacyLocalStorageGet(LEGACY_HOME_TOKEN_KEY);
  if (legacy === null) return null;
  memory.set(HOME_TOKEN_KEY, legacy);
  if (await persist(HOME_TOKEN_KEY, legacy)) legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
  return legacy;
}

/**
 * Async read with migration. A vault miss falls back once to the plaintext
 * `localStorage` copy, moves it into the vault, and purges the copy. The
 * pre-rename home-token key migrates the same way, in both storage modes.
 */
export async function getSecureToken(key: string): Promise<string | null> {
  const resolved = await resolveMode();
  if (resolved === 'electron-session-only') return memory.get(key) ?? null;

  if (resolved === 'browser') {
    const current = legacyLocalStorageGet(key);
    if (current !== null) return current;
    if (key === HOME_TOKEN_KEY) {
      const legacy = legacyLocalStorageGet(LEGACY_HOME_TOKEN_KEY);
      if (legacy === null) return null;
      try {
        localStorage.setItem(HOME_TOKEN_KEY, legacy);
        legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
      } catch {
        // Storage unavailable: the legacy value still reads until it is.
      }
      return legacy;
    }
    return null;
  }

  const cached = memory.get(key);
  if (cached !== undefined) return cached;
  try {
    const stored = await window.backspace!.getSecureToken!(key);
    if (stored !== null) {
      memory.set(key, stored);
      legacyLocalStorageRemove(key);
      return stored;
    }
  } catch {
    // Vault unreachable: fall through to the legacy copy rather than
    // signing the user out over a transient IPC failure.
  }
  if (key === HOME_TOKEN_KEY) {
    const migrated = await migrateLegacyHomeToken();
    if (migrated !== null) return migrated;
  }
  const legacy = legacyLocalStorageGet(key);
  if (legacy === null) return null;
  memory.set(key, legacy);
  const persisted = await persist(key, legacy);
  if (persisted) legacyLocalStorageRemove(key);
  return legacy;
}

/** Writes to the vault. Returns false when the vault refused or is unavailable. */
async function persist(key: string, value: string): Promise<boolean> {
  try {
    return (await window.backspace!.setSecureToken!(key, value)) === true;
  } catch {
    return false;
  }
}

/**
 * Stores `value` under `key`. The sync-visible store (memory cache or
 * `localStorage`) is updated before this returns; the vault write completes
 * asynchronously and a legacy plaintext copy is purged only on confirmation.
 */
export function setSecureToken(key: string, value: string): Promise<void> {
  if (mode === 'browser') {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage unavailable: the in-memory store still holds the session.
    }
    if (key === HOME_TOKEN_KEY) legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
    return Promise.resolve();
  }
  if (mode === 'unknown') {
    // Not hydrated yet: assume the browser path only when there is no vault
    // bridge at all, otherwise keep it in memory until hydration resolves.
    if (!hasVaultBridge()) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // As above.
      }
      if (key === HOME_TOKEN_KEY) legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
      return Promise.resolve();
    }
    memory.set(key, value);
    return Promise.resolve();
  }
  memory.set(key, value);
  if (mode === 'electron-session-only') return Promise.resolve();
  return persist(key, value).then((ok) => {
    if (!ok) return;
    legacyLocalStorageRemove(key);
    if (key === HOME_TOKEN_KEY) {
      legacyLocalStorageRemove(LEGACY_HOME_TOKEN_KEY);
      void deleteFromVault(LEGACY_HOME_TOKEN_KEY);
    }
  });
}

/** Removes `key` from the sync-visible store immediately, then from the vault. */
export function deleteSecureToken(key: string): Promise<void> {
  // The sync-visible store is cleared first, whatever the mode: a reader
  // must never see a token being deleted. A stale vault entry left behind
  // by a failed IPC delete is purged by the next delete or overwritten by
  // the next set. Deleting the home token also deletes its pre-rename key,
  // so a not-yet-migrated legacy copy cannot resurrect the session.
  const keys = key === HOME_TOKEN_KEY ? [key, LEGACY_HOME_TOKEN_KEY] : [key];
  for (const k of keys) {
    memory.delete(k);
    legacyLocalStorageRemove(k);
  }
  if (mode === 'electron-secure') return deleteFromVault(keys);
  if (mode === 'electron-session-only') return Promise.resolve();
  return resolveMode().then((resolved) => {
    if (resolved === 'electron-secure') return deleteFromVault(keys);
    return undefined;
  });
}

function deleteFromVault(keys: string | readonly string[]): Promise<void> {
  const list = typeof keys === 'string' ? [keys] : keys;
  return Promise.all(
    list.map((key) =>
      window.backspace!.deleteSecureToken!(key).then(
        () => undefined,
        () => undefined,
      ),
    ),
  ).then(() => undefined);
}

/**
 * Boot hydration: resolves the mode and loads the home token into memory so
 * `authStore` can start authenticated. Callers render only after this
 * resolves; it never rejects. Returns the home token, or null.
 */
export function hydrateSecureTokens(): Promise<string | null> {
  if (!hydration) {
    hydration = (async () => {
      try {
        return await getSecureToken(HOME_TOKEN_KEY);
      } catch {
        return null;
      }
    })();
  }
  return hydration;
}

/** Test-only: drops the resolved mode, memory cache, and hydration promise. */
export function __resetSecureTokensForTests(): void {
  mode = 'unknown';
  memory.clear();
  hydration = null;
}
