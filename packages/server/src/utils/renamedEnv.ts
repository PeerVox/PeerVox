/**
 * The project's own environment variables, which were `BACKSPACE_*` up to
 * 1.15.0-rc.1 and are `PEERVOX_*` since. The old names keep working: an
 * operator's `.env` outlives the update that renamed them, and a variable that
 * silently stopped counting would, for one, turn a disabled update check back on.
 */
const RENAMED = ['COMMIT', 'IMAGE', 'IMAGE_TAG', 'INSTALL_CHANNEL', 'SOURCE_URL', 'UPDATE_CHECK'] as const;

export type RenamedEnvName = (typeof RENAMED)[number];

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim() === '';
}

/**
 * The name to read `name` under: the new one, unless only the old one is set.
 * A blank new value counts as unset, because the image declares
 * `PEERVOX_COMMIT` even when it was built without a commit.
 */
export function renamedEnvKey(name: RenamedEnvName, env: NodeJS.ProcessEnv = process.env): string {
  const current = `PEERVOX_${name}`;
  const legacy = `BACKSPACE_${name}`;
  return isBlank(env[current]) && env[legacy] !== undefined ? legacy : current;
}

/** The old names this process still depends on, for the notice at startup. */
export function legacyEnvKeysInUse(env: NodeJS.ProcessEnv = process.env): string[] {
  return RENAMED.map((name) => renamedEnvKey(name, env)).filter(
    (key) => key.startsWith('BACKSPACE_') && !isBlank(env[key])
  );
}
