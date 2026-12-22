import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  startSystemAudio: vi.fn(),
  stopSystemAudio: vi.fn(),
  listSystemAudioApps: vi.fn(),
}));
const platform = vi.hoisted(() => ({ getElectronAPI: vi.fn(), isElectron: () => false }));
vi.mock('../platform/platform', () => platform);
vi.mock('../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({ setInputVolume: vi.fn() }) },
}));

import { isAppSystemAudioSource, userDevicesSignature } from './systemAudioSourcePure';

// The module keeps the shared-link count between calls; each test gets a fresh copy.
let acquireAppExcludedSystemAudio: typeof import('./systemAudioSource').acquireAppExcludedSystemAudio;
let currentSystemAudioScope: typeof import('./systemAudioSource').currentSystemAudioScope;
let listSystemAudioApps: typeof import('./systemAudioSource').listSystemAudioApps;
let relinkSystemAudioScope: typeof import('./systemAudioSource').relinkSystemAudioScope;
let systemAudioScopeChanged: typeof import('./systemAudioSource').systemAudioScopeChanged;
let useVoiceStore: typeof import('../stores/voiceStore').useVoiceStore;

const CHROME: SystemAudioApp = {
  match: { 'application.process.binary': 'chrome', 'application.name': 'Google Chrome' },
  name: 'Google Chrome',
};
const SPOTIFY: SystemAudioApp = {
  match: { 'application.process.binary': 'spotify', 'application.name': 'Spotify' },
  name: 'Spotify',
};

function setScope(audioScope: 'all' | 'apps', audioApps: SystemAudioApp[] = []): void {
  useVoiceStore.getState().setScreenShareConfig({ audioScope, audioApps });
}

/**
 * #358: on the Linux desktop app the system audio of a share is the virtual
 * source the main process builds without PeerVox's own playback. The track
 * must come from that source and take it down again when it stops.
 */

function fakeTrack() {
  const listeners = new Map<string, () => void>();
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn((type: string, fn: () => void) => listeners.set(type, fn)),
  };
  return { track: track as unknown as MediaStreamTrack, raw: track, listeners };
}

function stubMedia(devices: Array<Partial<MediaDeviceInfo>>, track: MediaStreamTrack | undefined) {
  const getUserMedia = vi.fn(async () => ({ getAudioTracks: () => (track ? [track] : []) }));
  const enumerateDevices = vi.fn(async () => devices as MediaDeviceInfo[]);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } });
  return { getUserMedia, enumerateDevices };
}

beforeEach(async () => {
  vi.resetModules();
  ({
    acquireAppExcludedSystemAudio,
    currentSystemAudioScope,
    listSystemAudioApps,
    relinkSystemAudioScope,
    systemAudioScopeChanged,
  } = await import('./systemAudioSource'));
  ({ useVoiceStore } = await import('../stores/voiceStore'));
  api.startSystemAudio.mockReset();
  api.stopSystemAudio.mockReset().mockResolvedValue(undefined);
  api.listSystemAudioApps.mockReset();
  platform.getElectronAPI.mockReset().mockReturnValue(api);
  useVoiceStore.setState({
    screenShareConfig: { ...useVoiceStore.getState().screenShareConfig, audioScope: 'all', audioApps: [] },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('acquireAppExcludedSystemAudio', () => {
  it('returns null in a browser and on a desktop app without the bridge', async () => {
    platform.getElectronAPI.mockReturnValue(undefined);
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    platform.getElectronAPI.mockReturnValue({});
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
  });

  it('returns null, and opens nothing, when the main process has no source', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: false, reason: 'no-pipewire' });
    const media = stubMedia([], undefined);
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('returns null when starting throws, and unlinks in case it half-succeeded', async () => {
    api.startSystemAudio.mockRejectedValue(new Error('ipc'));
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('opens the virtual source by its device id, without voice processing', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const { track } = fakeTrack();
    const media = stubMedia(
      [
        { kind: 'audioinput', label: 'Default - vencord-screen-share', deviceId: 'default' },
        { kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'virt-1' },
      ],
      track,
    );
    expect(await acquireAppExcludedSystemAudio()).toBe(track);
    expect(media.getUserMedia).toHaveBeenCalledWith({
      audio: {
        deviceId: { exact: 'virt-1' },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
      },
    });
    expect(api.stopSystemAudio).not.toHaveBeenCalled();
  });

  it('takes the source down when the track stops or ends', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const stopped = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], stopped.track);
    const originalStop = stopped.raw.stop;
    const track = await acquireAppExcludedSystemAudio();
    track!.stop();
    expect(originalStop).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);

    api.stopSystemAudio.mockClear();
    const ended = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], ended.track);
    await acquireAppExcludedSystemAudio();
    ended.listeners.get('ended')!();
    await Promise.resolve();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('waits for a source that shows up late', async () => {
    vi.useFakeTimers();
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const { track } = fakeTrack();
    const media = stubMedia([{ kind: 'audioinput', label: 'Default', deviceId: 'default' }], track);
    media.enumerateDevices
      .mockResolvedValueOnce([{ kind: 'audioinput', label: 'Default', deviceId: 'default' }] as MediaDeviceInfo[])
      .mockResolvedValueOnce([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'late' }] as MediaDeviceInfo[]);
    const pending = acquireAppExcludedSystemAudio();
    await vi.advanceTimersByTimeAsync(400);
    expect(await pending).toBe(track);
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('gives up, and unlinks, when the source never appears', async () => {
    vi.useFakeTimers();
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const media = stubMedia([{ kind: 'audioinput', label: 'Default', deviceId: 'default' }], undefined);
    const pending = acquireAppExcludedSystemAudio();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBeNull();
    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('unlinks when the device cannot be opened', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const media = stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], undefined);
    media.getUserMedia.mockRejectedValue(new DOMException('busy', 'NotReadableError'));
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('unlinks when the opened stream has no audio track', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], undefined);
    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('shares one link between overlapping captures and unlinks with the last one', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const first = fakeTrack();
    const second = fakeTrack();
    const media = stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], first.track);
    const a = await acquireAppExcludedSystemAudio();
    media.getUserMedia.mockResolvedValue({ getAudioTracks: () => [second.track] });
    const b = await acquireAppExcludedSystemAudio();
    expect(api.startSystemAudio).toHaveBeenCalledTimes(1);

    a!.stop();
    expect(api.stopSystemAudio).not.toHaveBeenCalled();
    a!.stop(); // stopping twice is still one release
    expect(api.stopSystemAudio).not.toHaveBeenCalled();
    b!.stop();
    await Promise.resolve();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
  });

  it('links again for a capture that starts after the last one ended', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const first = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], first.track);
    (await acquireAppExcludedSystemAudio())!.stop();
    await Promise.resolve();
    expect(api.stopSystemAudio).toHaveBeenCalledTimes(1);
    await acquireAppExcludedSystemAudio();
    expect(api.startSystemAudio).toHaveBeenCalledTimes(2);
  });

  it('starts once for two captures that begin together', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const first = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], first.track);
    await Promise.all([acquireAppExcludedSystemAudio(), acquireAppExcludedSystemAudio()]);
    expect(api.startSystemAudio).toHaveBeenCalledTimes(1);
  });
});

describe('audio scope', () => {
  it('is all apps by default, and the selected apps when picked', () => {
    expect(currentSystemAudioScope()).toEqual({ kind: 'all' });
    setScope('apps', [CHROME]);
    expect(currentSystemAudioScope()).toEqual({ kind: 'apps', apps: [CHROME] });
    setScope('apps', []);
    expect(currentSystemAudioScope()).toEqual({ kind: 'apps', apps: [] });
  });

  it('detects kind and membership changes, ignoring order', () => {
    expect(systemAudioScopeChanged({ kind: 'all' }, { kind: 'all' })).toBe(false);
    expect(systemAudioScopeChanged({ kind: 'all' }, { kind: 'apps', apps: [CHROME] })).toBe(true);
    expect(systemAudioScopeChanged({ kind: 'apps', apps: [CHROME, SPOTIFY] }, { kind: 'apps', apps: [SPOTIFY, CHROME] })).toBe(false);
    expect(systemAudioScopeChanged({ kind: 'apps', apps: [CHROME] }, { kind: 'apps', apps: [CHROME, SPOTIFY] })).toBe(true);
  });

  it('starts the source with the selected apps', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share', scope: 'apps' });
    const { track } = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], track);
    setScope('apps', [CHROME]);
    expect(await acquireAppExcludedSystemAudio()).toBe(track);
    expect(api.startSystemAudio).toHaveBeenCalledWith({ kind: 'apps', apps: [CHROME] });
  });

  it('rejects an older desktop response that does not confirm the selected-app scope', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const media = stubMedia([], undefined);
    setScope('apps', [CHROME]);

    expect(await acquireAppExcludedSystemAudio()).toBeNull();
    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(api.stopSystemAudio).toHaveBeenCalledOnce();
  });

  it('re-links with the new scope while the source is held, and not when unchanged', async () => {
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share' });
    const { track } = fakeTrack();
    stubMedia([{ kind: 'audioinput', label: 'vencord-screen-share', deviceId: 'v' }], track);
    const held = await acquireAppExcludedSystemAudio();
    expect(held).toBe(track);

    setScope('apps', [SPOTIFY]);
    api.startSystemAudio.mockResolvedValue({ ok: true, label: 'vencord-screen-share', scope: 'apps' });
    await expect(relinkSystemAudioScope()).resolves.toBe(true);
    expect(api.startSystemAudio).toHaveBeenLastCalledWith({ kind: 'apps', apps: [SPOTIFY] });

    await expect(relinkSystemAudioScope()).resolves.toBe(true);
    expect(api.startSystemAudio).toHaveBeenCalledTimes(2);

    held!.stop();
  });

  it('does not re-link when the source is not held', async () => {
    await expect(relinkSystemAudioScope()).resolves.toBe(false);
    expect(api.startSystemAudio).not.toHaveBeenCalled();
  });

  it('lists the apps playing sound, or null where the source cannot be built', async () => {
    api.listSystemAudioApps.mockResolvedValue([CHROME]);
    await expect(listSystemAudioApps()).resolves.toEqual([CHROME]);
    platform.getElectronAPI.mockReturnValue({});
    await expect(listSystemAudioApps()).resolves.toBeNull();
    platform.getElectronAPI.mockReturnValue(undefined);
    await expect(listSystemAudioApps()).resolves.toBeNull();
  });
});

describe('isAppSystemAudioSource', () => {
  it('recognises the virtual source and nothing else', () => {
    expect(isAppSystemAudioSource({ kind: 'audioinput', label: 'vencord-screen-share' })).toBe(true);
    expect(isAppSystemAudioSource({ kind: 'audioinput', label: 'Built-in Audio Analog Stereo' })).toBe(false);
    expect(isAppSystemAudioSource({ kind: 'audiooutput', label: 'vencord-screen-share' })).toBe(false);
  });
});

describe('userDevicesSignature', () => {
  const mic = { kind: 'audioinput', deviceId: 'mic-1', groupId: 'g1', label: 'USB Mic' } as MediaDeviceInfo;
  const def = { kind: 'audioinput', deviceId: 'default', groupId: 'g1', label: 'Default - USB Mic' } as MediaDeviceInfo;
  const source = {
    kind: 'audioinput', deviceId: 'vs-1', groupId: 'g9', label: 'vencord-screen-share',
  } as MediaDeviceInfo;

  it('does not change when only the share source appears or goes', () => {
    expect(userDevicesSignature([def, mic, source])).toBe(userDevicesSignature([def, mic]));
  });

  it('does not depend on the order of the list', () => {
    expect(userDevicesSignature([mic, def])).toBe(userDevicesSignature([def, mic]));
  });

  it('changes when a device is added or removed', () => {
    const headset = { kind: 'audioinput', deviceId: 'hs-1', groupId: 'g2', label: 'Headset' } as MediaDeviceInfo;
    expect(userDevicesSignature([def, mic, headset])).not.toBe(userDevicesSignature([def, mic]));
  });

  it('changes when the OS default moves to another device, though no deviceId changes', () => {
    // Chromium keeps the `default` entry's id and relabels it; the handler re-acquires on this.
    const movedDefault = { ...def, groupId: 'g2', label: 'Default - Headset' } as MediaDeviceInfo;
    const headset = { kind: 'audioinput', deviceId: 'hs-1', groupId: 'g2', label: 'Headset' } as MediaDeviceInfo;
    expect(userDevicesSignature([movedDefault, mic, headset])).not.toBe(userDevicesSignature([def, mic, headset]));
  });
});
