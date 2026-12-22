import { getElectronAPI } from '../platform/platform';
import { useVoiceStore } from '../stores/voiceStore';
import {
  isAppSystemAudioSource,
  systemAudioScopeChanged,
  userDevicesSignature,
} from './systemAudioSourcePure';

export { isAppSystemAudioSource, systemAudioScopeChanged, userDevicesSignature };

/**
 * System audio without PeerVox's own playback, on the desktop app where
 * Chromium's loopback cannot leave it out (#358, Linux). The main process
 * routes every other app's playback into a virtual PipeWire source
 * (packages/desktop/src/systemAudio.ts); here that source is opened like a
 * microphone and its track replaces the loopback track of the share.
 *
 * The scope the user picked decides what the source carries: `'all'` (every
 * app except Backspace) or `'apps'` (only the apps in the config). A scope
 * change re-links the source in place, so the track a capture already holds
 * keeps playing with the new scope — no re-capture, no new prompt.
 */

/** How long the virtual source gets to show up in the device list after the link is made. */
const DEVICE_WAIT_MS = 3000;
const DEVICE_POLL_MS = 150;

/**
 * Whether this desktop app has the bridge the source needs. The web client
 * tells the main process so when it asks what a system-audio share carries
 * (`getSystemAudioCapability`): only a client that opens the source leaves
 * PeerVox's own playback out on Linux.
 */
export function canOpenAppSystemAudioSource(): boolean {
  const api = getElectronAPI();
  return typeof api?.startSystemAudio === 'function' && typeof api.stopSystemAudio === 'function';
}

/** The scope the current config asks the source to carry. */
export function currentSystemAudioScope(): SystemAudioScope {
  const { audioScope, audioApps } = useVoiceStore.getState().screenShareConfig;
  return audioScope === 'apps' && audioApps.length > 0 ? { kind: 'apps', apps: audioApps } : { kind: 'all' };
}

/** The apps playing sound right now, for the audio-source picker; null where the source cannot be built. */
export async function listSystemAudioApps(): Promise<SystemAudioApp[] | null> {
  const api = getElectronAPI();
  if (typeof api?.listSystemAudioApps !== 'function') return null;
  try {
    return await api.listSystemAudioApps();
  } catch {
    return null;
  }
}

type StartResult = Awaited<ReturnType<NonNullable<NonNullable<ReturnType<typeof getElectronAPI>>['startSystemAudio']>>>;

/**
 * Captures that are starting or hold the source. The main process has one
 * link, shared by all of them: it is made by the first and taken down by the
 * last, so one capture stopping (the setup screen discarding a preview, a late
 * toggle capture) never removes the source another one is reading.
 */
let holders = 0;
let starting: Promise<StartResult> | null = null;
/** The scope the link currently carries, so a scope change re-links instead of re-opening. */
let linkedScope: SystemAudioScope | null = null;

/** `null` when the desktop app has no such source (or this is a browser): the caller keeps the loopback capture. */
export async function acquireAppExcludedSystemAudio(): Promise<MediaStreamTrack | null> {
  const api = getElectronAPI();
  if (!api?.startSystemAudio || !api.stopSystemAudio) return null;

  holders++;
  let dropped = false;
  /** Give up this capture's share of the source; the link goes with the last one. */
  const drop = (unlink: boolean): void => {
    if (dropped) return;
    dropped = true;
    if (--holders > 0) return;
    starting = null;
    linkedScope = null;
    if (unlink) void api.stopSystemAudio?.().catch(() => undefined);
  };

  try {
    const scope = currentSystemAudioScope();
    if (starting && linkedScope && systemAudioScopeChanged(linkedScope, scope)) {
      // A scope change while a start is in flight: wait for it, then re-link
      // below with the scope as it stands now.
      await starting;
      starting = null;
    }
    if (!starting) {
      starting = api.startSystemAudio(scope);
      linkedScope = scope;
    }
    const result = await starting;
    if (!result.ok) {
      drop(false);
      return null;
    }
    if (linkedScope && systemAudioScopeChanged(linkedScope, currentSystemAudioScope())) {
      // The scope changed while the start was in flight: re-link with the
      // scope as it stands now, keeping the device the track opens.
      const relinked = await api.startSystemAudio(currentSystemAudioScope());
      if (!relinked.ok) {
        drop(false);
        return null;
      }
      linkedScope = currentSystemAudioScope();
    }

    const deviceId = await waitForDevice(result.label);
    if (!deviceId) {
      console.warn('[ScreenShare] The system-audio source did not appear in the device list');
      drop(true);
      return null;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
      },
    });
    const track = stream.getAudioTracks()[0];
    if (!track) {
      drop(true);
      return null;
    }
    // The link lives as long as the tracks: stopping one, by any path that
    // stops a capture track, gives up its share of it.
    const stopTrack = track.stop.bind(track);
    track.stop = (): void => {
      stopTrack();
      drop(true);
    };
    track.addEventListener('ended', () => drop(true), { once: true });
    return track;
  } catch (err) {
    console.warn('[ScreenShare] The system-audio source could not be started or opened:', err);
    // A start that threw may or may not have linked: take it down if nothing else holds it.
    drop(true);
    return null;
  }
}

/**
 * Re-link the source with the scope the config asks for now, without
 * re-opening the device: the track a capture already holds keeps playing,
 * with the new scope. No-op when the source is not held or the scope is
 * unchanged. Returns whether the source is held after the call.
 */
export async function relinkSystemAudioScope(): Promise<boolean> {
  const api = getElectronAPI();
  if (!api?.startSystemAudio || !api.stopSystemAudio || !linkedScope) return false;
  const scope = currentSystemAudioScope();
  if (!systemAudioScopeChanged(linkedScope, scope)) return true;
  try {
    const result = await api.startSystemAudio(scope);
    if (!result.ok) return false;
    linkedScope = scope;
    return true;
  } catch {
    return false;
  }
}

async function waitForDevice(label: string): Promise<string | null> {
  const deadline = Date.now() + DEVICE_WAIT_MS;
  for (;;) {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const found = devices.find((d) => d.kind === 'audioinput' && d.label.includes(label));
    if (found) return found.deviceId;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, DEVICE_POLL_MS));
  }
}
