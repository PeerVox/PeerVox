import { net } from 'electron';
import type { AppUpdater } from 'electron-updater';
import { REPOSITORY_URL } from './identity';

/** Answers with the newest stable release when asked for JSON. GitHub never names a pre-release here. */
const LATEST_RELEASE_URL = `${REPOSITORY_URL}/releases/latest`;
const LATEST_RELEASE_TIMEOUT_MS = 5_000;

/**
 * Whether the stable release tagged `stableTag` replaces the release candidate
 * `version`. The stable release of a version comes after all its candidates, so
 * equal numbers count as newer. False when `version` is not a candidate.
 */
export function stableReplacesCandidate(stableTag: string, version: string): boolean {
  const stable = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(stableTag);
  const candidate = /^(\d+)\.(\d+)\.(\d+)-rc\.\d+$/.exec(version);
  if (stable === null || candidate === null) return false;
  for (const part of [1, 2, 3]) {
    const difference = Number(stable[part]) - Number(candidate[part]);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

/**
 * The tag of the newest stable release, or null when there is none or GitHub
 * cannot be reached. `net.fetch` uses the system proxy, as electron-updater does.
 */
async function fetchLatestStableTag(): Promise<string | null> {
  try {
    const response = await net.fetch(LATEST_RELEASE_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(LATEST_RELEASE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { tag_name?: unknown } | null;
    return typeof body?.tag_name === 'string' ? body.tag_name : null;
  } catch {
    // Offline, or no stable release yet: GitHub then answers with a web page.
    return null;
  }
}

/**
 * Checks for an update. Every check goes through here.
 *
 * On its own, electron-updater only offers a pre-release build the later builds
 * of its own kind, so a release candidate would never move on to the stable
 * version it led to. When that version is out, the check looks at stable
 * releases instead. Nightlies are left on the nightly channel.
 */
export async function checkForUpdates(
  updater: AppUpdater,
  latestStableTag: () => Promise<string | null> = fetchLatestStableTag
): Promise<void> {
  const version = updater.currentVersion.version;
  if (/-rc\.\d+$/.test(version)) {
    const tag = await latestStableTag();
    updater.allowPrerelease = tag === null || !stableReplacesCandidate(tag, version);
  }
  await updater.checkForUpdates();
}
