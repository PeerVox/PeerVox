import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * App icons for the audio-source picker, resolved in the main process.
 *
 * PipeWire nodes only sometimes carry `application.icon-name` (Backspace and
 * Chromium do; Spotify and Firefox do not), so the icon name is looked up
 * from the freedesktop `.desktop` files whose `Exec=` names the node's
 * binary, then the icon is found in the icon themes. The file is returned as
 * a data URL: the renderer cannot read the filesystem, and a `file://` URL
 * would need a CSP exception for every theme directory. SVG icons are
 * rasterized by the browser at display size, so no image processing is
 * needed here. Everything degrades to "no icon" — the picker falls back to
 * the text row.
 *
 * Results are cached per `deps` object (the picker refreshes every few
 * seconds, and re-scanning every `.desktop` file and probing every theme
 * size for each app on each refresh would be pure waste). Callers that want
 * the cache to hit must pass the same `deps` object every time.
 */

export interface AppIconDeps {
  /** `process.env.XDG_DATA_HOME` / `XDG_DATA_DIRS`, falling back to the defaults. */
  dataHome?: string;
  dataDirs?: string[];
  /** `process.env.XDG_CURRENT_DESKTOP` / `XDG_SESSION_DESKTOP`, e.g. `KDE`. */
  currentDesktop?: string;
  /** `process.env.HOME`. */
  home?: string;
  /** `process.env.XDG_ICON_THEME`, e.g. `breeze`. */
  iconTheme?: string;
  readFile?: (path: string) => Buffer;
  exists?: (path: string) => boolean;
  readdir?: (path: string) => string[];
}

const DEFAULT_DATA_DIRS = ['/usr/local/share', '/usr/share'];
const ICON_SIZES = [48, 64, 96, 128, 256];
const ICON_EXTENSIONS = ['png', 'svg', 'xpm'];

interface IconCache {
  /** Binary → icon name, or null when no `.desktop` entry names it. */
  byBinary: Map<string, string | null>;
  /** Icon name → icon file, or null when no theme has it. */
  byName: Map<string, string | null>;
  /** Resolved data URL (or null) per `binary|iconName` pair. */
  byPair: Map<string, string | null>;
}

const iconCaches = new WeakMap<AppIconDeps, IconCache>();

function iconCacheFor(deps: AppIconDeps): IconCache {
  let cache = iconCaches.get(deps);
  if (!cache) {
    cache = { byBinary: new Map(), byName: new Map(), byPair: new Map() };
    iconCaches.set(deps, cache);
  }
  return cache;
}

/** The `Icon=` value of the first `.desktop` entry whose `Exec=` names `binary`. */
export function iconNameForBinary(binary: string, deps: AppIconDeps = {}): string | null {
  const cache = iconCacheFor(deps);
  if (cache.byBinary.has(binary)) return cache.byBinary.get(binary) ?? null;
  const dataHome = deps.dataHome ?? join(deps.home ?? homedir(), '.local/share');
  const dirs = [...(deps.dataDirs ?? DEFAULT_DATA_DIRS), dataHome];
  const readFile = deps.readFile ?? ((path: string) => readFileSync(path));
  const readdir = deps.readdir ?? ((path: string) => readdirSync(path));
  let found: string | null = null;
  for (const dir of dirs) {
    let entries: string[];
    try {
      entries = readdir(join(dir, 'applications'));
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.desktop')) continue;
      let content: string;
      try {
        content = readFile(join(dir, 'applications', entry)).toString('utf8');
      } catch {
        continue;
      }
      found = desktopIconForBinary(content, binary);
      if (found) break;
    }
    if (found) break;
  }
  cache.byBinary.set(binary, found);
  return found;
}

function desktopIconForBinary(content: string, binary: string): string | null {
  let inEntry = false;
  let exec: string | null = null;
  let icon: string | null = null;
  for (const line of content.split('\n')) {
    if (line.startsWith('[')) {
      if (inEntry && execMatchesBinary(exec, binary)) return icon;
      inEntry = line.trim() === '[Desktop Entry]';
      exec = null;
      icon = null;
      continue;
    }
    if (!inEntry) continue;
    if (line.startsWith('Exec=')) exec = line.slice('Exec='.length).trim();
    else if (line.startsWith('Icon=')) icon = line.slice('Icon='.length).trim() || null;
  }
  return inEntry && execMatchesBinary(exec, binary) ? icon : null;
}

function execMatchesBinary(exec: string | null, binary: string): boolean {
  if (!exec) return false;
  const tokens = exec.split(/\s+/).map((token) => token.replace(/^"|"$/g, ''));
  const first = tokens[0] ?? '';
  if (first === binary || first.endsWith(`/${binary}`)) return true;
  // Flatpak launches: `flatpak run ... --command=<binary> <app-id>`. The
  // binary is the `--command=` argument, not the first token.
  if (first === 'flatpak' || first.endsWith('/flatpak')) {
    return tokens.some((token) => token === `--command=${binary}` || token === binary);
  }
  return false;
}

/** The first icon file for `iconName` in the active theme, or null. */
export function iconFileForName(iconName: string, deps: AppIconDeps = {}): string | null {
  const cache = iconCacheFor(deps);
  if (cache.byName.has(iconName)) return cache.byName.get(iconName) ?? null;
  const dataHome = deps.dataHome ?? join(deps.home ?? homedir(), '.local/share');
  const dirs = [...(deps.dataDirs ?? DEFAULT_DATA_DIRS), dataHome];
  const exists = deps.exists ?? existsSync;
  const themes = [deps.iconTheme, 'hicolor'].filter((theme): theme is string => Boolean(theme));
  let found: string | null = null;
  for (const theme of themes) {
    for (const dir of dirs) {
      for (const size of ICON_SIZES) {
        for (const ext of ICON_EXTENSIONS) {
          const path = join(dir, 'icons', theme, `${size}x${size}`, 'apps', `${iconName}.${ext}`);
          if (exists(path)) { found = path; break; }
        }
        if (found) break;
      }
      if (found) break;
      const scalable = join(dir, 'icons', theme, 'scalable', 'apps', `${iconName}.svg`);
      if (exists(scalable)) { found = scalable; break; }
    }
    if (found) break;
  }
  cache.byName.set(iconName, found);
  return found;
}

/**
 * A data URL for `binary`'s icon, or null when no `.desktop` entry or icon
 * file can be found. `iconName` (the node's `application.icon-name`, when
 * present) is tried before the `.desktop` lookup.
 */
export function resolveAppIcon(binary: string | undefined, iconName: string | undefined, deps: AppIconDeps = {}): string | null {
  const cache = iconCacheFor(deps);
  const key = `${binary ?? ''}|${iconName ?? ''}`;
  if (cache.byPair.has(key)) return cache.byPair.get(key) ?? null;
  const readFile = deps.readFile ?? ((path: string) => readFileSync(path));
  const candidates = [iconName, binary ? iconNameForBinary(binary, deps) : null].filter((name): name is string => Boolean(name));
  let resolved: string | null = null;
  for (const name of candidates) {
    const file = iconFileForName(name, deps);
    if (!file) continue;
    try {
      const data = readFile(file);
      const mime = file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.xpm') ? 'image/x-xpixmap' : 'image/png';
      resolved = `data:${mime};base64,${data.toString('base64')}`;
      break;
    } catch {
      continue;
    }
  }
  cache.byPair.set(key, resolved);
  return resolved;
}
