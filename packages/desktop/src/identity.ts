/**
 * Who this app is to the operating system, in one place.
 *
 * electron-builder.yml and package.json carry the same values for the installers
 * (`appId`, `productName`, `protocols`, `desktopName`, `nsis.guid`);
 * identity.test.ts fails when the two sides drift apart.
 */

export const APP_NAME = 'PeerVox';

/** Windows AppUserModelId, macOS bundle id and Linux desktop-file id. */
export const APP_ID = 'app.peervox.PeerVox';

export const REPOSITORY_URL = 'https://github.com/PeerVox/PeerVox';

/**
 * The instance a managed deployment pins through the environment, or null.
 * `BACKSPACE_URL` is the name up to 1.15.0-rc.1, still read where it is set.
 */
export function instanceUrlFromEnv(env: NodeJS.ProcessEnv): string | null {
  return env.PEERVOX_URL || env.BACKSPACE_URL || null;
}

/** Name of the Windows `Run` value that starts the app at login. */
export const LOGIN_ITEM_NAME = APP_NAME;

/** Name, without `.desktop`, of the Linux autostart entry. */
export const LINUX_AUTOSTART_NAME = 'peervox';

/**
 * What the app was called up to 1.14. Installed copies are updated in place, so
 * the profile and the login item they left behind are looked up under this name.
 */
export const LEGACY_APP_NAME = 'Backspace';

/**
 * URL schemes the app answers. `backspace` stays: links already shared use it,
 * and instances running Backspace still hand them out.
 */
export const DEEP_LINK_SCHEMES = ['peervox', 'backspace'] as const;

/**
 * The deep link in the form every web client understands, or null when `value`
 * is not one. The page comes from the instance, and one that predates the rename
 * only accepts `backspace://`.
 */
export function normalizeDeepLink(value: string): string | null {
  for (const scheme of DEEP_LINK_SCHEMES) {
    const prefix = `${scheme}://`;
    if (value.startsWith(prefix)) return `backspace://${value.slice(prefix.length)}`;
  }
  return null;
}

/** The first deep link on a command line, normalized, or null. */
export function deepLinkFromArgs(args: readonly string[]): string | null {
  for (const arg of args) {
    const link = normalizeDeepLink(arg);
    if (link !== null) return link;
  }
  return null;
}
