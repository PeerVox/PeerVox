/**
 * System audio for a screen share without PeerVox's own playback (#358).
 *
 * Chromium can leave the app out of a loopback capture only on Windows 11 and
 * macOS 14.2+ (docs/systems/voice.md, "System Audio Loopback"). On Linux the
 * capture is the monitor of the whole mix, so the voices PeerVox plays come
 * back to the viewers. Here the capture is built from the other side: PipeWire
 * is asked (through `@vencord/venmic`, the module Vesktop uses) to route every
 * playback stream except PeerVox's own into a virtual source, and the web
 * client opens that source like a microphone.
 *
 * This file only decides what to exclude and drives the link; the PipeWire
 * work is venmic's. The module is an optional dependency that exists on Linux
 * only, so it is loaded lazily and everything here degrades to "unavailable".
 */

/** Name venmic gives the virtual source; the web client finds the device by it. */
export const SYSTEM_AUDIO_SOURCE_LABEL = 'vencord-screen-share';

/** A PipeWire node's properties, matched by exact string equality. */
export type NodeMatch = Record<string, string>;

/** The part of `@vencord/venmic`'s `PatchBay` used here. */
export interface PatchBayLike {
  link(data: { exclude?: NodeMatch[]; include?: NodeMatch[]; only_speakers: boolean; only_default_speakers?: boolean; ignore_devices: boolean }): boolean;
  unlink(): void;
  list(props?: string[]): NodeMatch[];
}

export interface PatchBayModule {
  PatchBay: (new () => PatchBayLike) & { hasPipeWire(): boolean };
}

export type SystemAudioStart =
  | { ok: true; label: string; scope?: 'apps' }
  | { ok: false; reason: 'unsupported-platform' | 'sandboxed' | 'module-missing' | 'no-pipewire' | 'link-failed' };

/**
 * What a system-audio capture carries. `'all'` is every app except Backspace
 * itself (the exclude link). `'apps'` is only the listed apps: each entry is
 * one PipeWire node match, and venmic ORs the entries and ANDs the properties
 * inside one, so an entry may pin an app by name, by binary, or by both.
 */
export type SystemAudioScope =
  | { kind: 'all' }
  | { kind: 'apps'; apps: SystemAudioApp[] };

/** One app currently playing sound, as the renderer lists it for the picker. */
export interface SystemAudioApp {
  /** The match that selects this app's playback nodes. */
  match: NodeMatch;
  /** Display name: `application.name`, falling back to `node.name`. */
  name: string;
  /** Data URL of the app's icon, when one could be resolved (Linux only). */
  icon?: string;
}

/**
 * Playback streams some apps name after their audio engine rather than the
 * app — Discord's voice playback is "WEBRTC VoiceEngine" on every stream.
 * The binary is the recognizable identity there, so it wins for display.
 * Matching is unaffected: the match keeps every property the node carries.
 */
const GENERIC_ENGINE_NAMES = new Set(['WEBRTC VoiceEngine']);

export interface SystemAudioController {
  /** Whether `start` can work on this machine (platform, module, PipeWire). The module load is cached, the probe is not: PipeWire may come up later. */
  isAvailable(): boolean;
  start(scope?: SystemAudioScope): SystemAudioStart;
  stop(): void;
  /** Apps playing sound right now, or null where the source cannot be built. */
  listApps(): SystemAudioApp[] | null;
}

export interface SystemAudioDeps {
  platform: NodeJS.Platform;
  loadModule: () => PatchBayModule;
  /** Pids of every process of this Electron app (`app.getAppMetrics()`). */
  getPids: () => number[];
  /** `process.execPath`: the binary every Electron process of the app runs. */
  executablePath: string;
  /**
   * True where the app runs in a sandbox (Flatpak) whose PipeWire access has not been
   * checked against venmic: the Chromium loopback stays in use there.
   */
  isSandboxed?: () => boolean;
  /** Resolves an app's icon data URL from its binary and `application.icon-name`. */
  resolveIcon?: (binary: string | undefined, iconName: string | undefined) => string | null;
  log?: (message: string, ...args: unknown[]) => void;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

/** Read the app identities carried by the renderer's IPC payload. */
export function parseSystemAudioScope(raw: unknown): SystemAudioScope {
  const scope = raw as { kind?: unknown; apps?: unknown } | null | undefined;
  if (scope?.kind !== 'apps') return { kind: 'all' };
  const apps: SystemAudioApp[] = [];
  for (const entry of Array.isArray(scope.apps) ? scope.apps : []) {
    const rawMatch: unknown = entry?.match;
    if (!rawMatch || typeof rawMatch !== 'object') continue;
    const match: NodeMatch = {};
    for (const key of ['application.process.binary', 'application.name', 'node.name']) {
      const value = (rawMatch as Record<string, unknown>)[key];
      if (typeof value === 'string' && value) match[key] = value;
    }
    const name = match['application.name'] ?? match['application.process.binary'] ?? match['node.name'];
    if (name) apps.push({ match, name });
  }
  return { kind: 'apps', apps };
}

/**
 * What to keep out of the virtual source. Matches are OR'd between entries and
 * AND'd inside one. The playback stream belongs to Chromium's audio-service
 * process, so each of the app's pids is listed; the binary name is added as
 * well because a sandboxed process can report a pid from its own namespace,
 * which no list of host pids would match.
 */
export function buildExcludeNodes(pids: readonly number[], executablePath: string): NodeMatch[] {
  const nodes: NodeMatch[] = [...new Set(pids)]
    .filter((pid) => Number.isInteger(pid) && pid > 0)
    .map((pid) => ({ 'application.process.id': String(pid) }));
  const binary = baseName(executablePath);
  if (binary) nodes.push({ 'application.process.binary': binary });
  return nodes;
}

/**
 * The include list for an `'apps'` scope: one entry per app, each pinning the
 * app by its binary name when known (the stable identity across windows and
 * restarts), by application name next, and by node name as a last resort.
 */
export function buildIncludeNodes(apps: readonly SystemAudioApp[]): NodeMatch[] {
  const seen = new Set<string>();
  const nodes: NodeMatch[] = [];
  for (const app of apps) {
    const binary = app.match['application.process.binary'];
    const name = app.match['application.name'];
    const nodeName = app.match['node.name'];
    const node: NodeMatch | null = binary ? { 'application.process.binary': binary }
      : name ? { 'application.name': name }
      : nodeName ? { 'node.name': nodeName } : null;
    if (!node) continue;
    node['media.class'] = 'Stream/Output/Audio';
    const key = JSON.stringify(node);
    if (seen.has(key)) continue;
    seen.add(key);
    nodes.push(node);
  }
  return nodes;
}

/**
 * The apps playing sound, from a `PatchBay.list()` result. Only a playback
 * stream (`Stream/Output/Audio`) is an app playing sound: hardware sinks and
 * sources (`Audio/Sink`, `Audio/Source`, and their `.../Internal` splits),
 * MIDI bridges, and video streams are infrastructure, not apps, and are
 * dropped. venmic's own loopback nodes are dropped by name — they carry no
 * application identity, but a `node.name` alone would otherwise offer them.
 * Backspace's own playback is excluded by the same pids and binary the link
 * excludes, so the picker never offers the call itself. Apps are keyed by
 * binary, falling back to name, so one app with several windows is one row.
 */
/** An app from `appsFromNodes`, plus the node's `application.icon-name` for icon resolution. */
export interface ListedApp extends SystemAudioApp {
  iconName?: string;
}

export function appsFromNodes(
  nodes: readonly NodeMatch[],
  pids: readonly number[],
  executablePath: string,
): ListedApp[] {
  const ownPids = new Set([...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0).map(String));
  const ownBinary = baseName(executablePath);
  const byKey = new Map<string, ListedApp>();
  for (const node of nodes) {
    if (node['media.class'] !== 'Stream/Output/Audio') continue;
    if ((node['node.name'] ?? '').startsWith('venmic-')) continue;
    if (ownPids.has(node['application.process.id'] ?? '')) continue;
    if (ownBinary && node['application.process.binary'] === ownBinary) continue;
    const binary = node['application.process.binary'];
    const appName = node['application.name'];
    const nodeName = node['node.name'];
    if (!binary && !appName && !nodeName) continue;
    const key = binary ?? appName ?? nodeName!;
    if (byKey.has(key)) continue;
    // Keep the match on the properties the node actually carries: `node.name`
    // and `application.name` are distinct properties, and venmic matches
    // them exactly.
    const match: NodeMatch = {};
    if (binary) match['application.process.binary'] = binary;
    if (appName) match['application.name'] = appName;
    if (nodeName) match['node.name'] = nodeName;
    const displayName = appName && GENERIC_ENGINE_NAMES.has(appName) && binary ? binary : appName ?? nodeName ?? binary!;
    byKey.set(key, { match, name: displayName, iconName: node['application.icon-name'] });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function createSystemAudioController(deps: SystemAudioDeps): SystemAudioController {
  const log = deps.log ?? (() => undefined);
  let module: PatchBayModule | null | undefined;
  let bay: PatchBayLike | null = null;
  let linked = false;

  function load(): PatchBayModule | null {
    if (module !== undefined) return module;
    if (deps.platform !== 'linux') return (module = null);
    try {
      module = deps.loadModule();
    } catch (err) {
      log('venmic could not be loaded:', err);
      module = null;
    }
    return module;
  }

  function reason(): Extract<SystemAudioStart, { ok: false }>['reason'] | null {
    if (deps.platform !== 'linux') return 'unsupported-platform';
    if (deps.isSandboxed?.()) return 'sandboxed';
    const loaded = load();
    if (!loaded) return 'module-missing';
    try {
      if (!loaded.PatchBay.hasPipeWire()) return 'no-pipewire';
    } catch (err) {
      log('PipeWire probe failed:', err);
      return 'no-pipewire';
    }
    return null;
  }

  return {
    isAvailable: () => reason() === null,

    start(scope: SystemAudioScope = { kind: 'all' }): SystemAudioStart {
      const unavailable = reason();
      if (unavailable) return { ok: false, reason: unavailable };
      const include = scope.kind === 'apps' ? buildIncludeNodes(scope.apps) : undefined;
      // venmic treats an empty include list as unrestricted.
      if (include?.length === 0) return { ok: false, reason: 'link-failed' };
      try {
        bay ??= new (module as PatchBayModule).PatchBay();
        // A second start relinks with the pids as they are now, and with the
        // scope as it is now: a scope change mid-share re-links the source
        // instead of restarting the capture.
        const ok = include
          ? bay.link({
              include,
              exclude: buildExcludeNodes(deps.getPids(), deps.executablePath),
              // The include list already limits this to app playback. venmic's
              // speaker filter would exclude apps routed to virtual outputs.
              only_speakers: false,
              only_default_speakers: false,
              ignore_devices: true,
            })
          : bay.link({
              exclude: buildExcludeNodes(deps.getPids(), deps.executablePath),
              only_speakers: true,
              ignore_devices: true,
            });
        if (!ok) return { ok: false, reason: 'link-failed' };
        linked = true;
        return { ok: true, label: SYSTEM_AUDIO_SOURCE_LABEL, ...(include ? { scope: 'apps' } : {}) };
      } catch (err) {
        log('venmic link failed:', err);
        return { ok: false, reason: 'link-failed' };
      }
    },

    stop(): void {
      if (!bay || !linked) return;
      linked = false;
      try {
        bay.unlink();
      } catch (err) {
        log('venmic unlink failed:', err);
      }
    },

    listApps(): SystemAudioApp[] | null {
      if (reason() !== null) return null;
      try {
        bay ??= new (module as PatchBayModule).PatchBay();
        // `list` keeps only nodes where *every* requested property is
        // non-empty, and returns the node's full property set. Asking for
        // `application.process.binary`/`application.process.id` would drop
        // apps whose node carries neither (Spotify's does not), so only the
        // properties every output node has are requested; `appsFromNodes`
        // reads the identity properties from the returned set.
        const nodes = bay.list(['media.class', 'node.name']);
        const listed = appsFromNodes(nodes, deps.getPids(), deps.executablePath);
        if (!deps.resolveIcon) return listed;
        return listed.map(({ iconName, ...app }) => {
          const icon = deps.resolveIcon?.(app.match['application.process.binary'], iconName) ?? undefined;
          return icon ? { ...app, icon } : app;
        });
      } catch (err) {
        log('venmic list failed:', err);
        return null;
      }
    },
  };
}

/**
 * `ownAudioInSystemAudio()` describes what Chromium's loopback does. A web
 * client that opens the source this module builds says so when it asks
 * (`clientUsesSource`), and for it PeerVox's own playback is left out
 * whatever the OS table says. A web client from before the source never opens
 * it and keeps the loopback, so it gets the OS verdict, and the module is not
 * loaded for it. Only `true` counts: the argument comes from the renderer.
 */
export function withSystemAudioSource<T extends string>(
  base: T,
  clientUsesSource: unknown,
  sourceAvailable: () => boolean,
): T | 'excluded' {
  return clientUsesSource === true && sourceAvailable() ? 'excluded' : base;
}
