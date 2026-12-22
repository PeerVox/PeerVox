/**
 * Pure helpers for the Linux system-audio source, kept apart from
 * `systemAudioSource.ts` so callers that only need the device-list logic
 * (the hot-plug handler, the microphone list) do not pull in the voice
 * store — and with it `AudioManager` — just to ask whether a device is the
 * virtual source.
 */

/** Name the main process gives the virtual source (`SYSTEM_AUDIO_SOURCE_LABEL` in packages/desktop/src/systemAudio.ts). */
export const SYSTEM_AUDIO_SOURCE_LABEL = 'vencord-screen-share';

/** The virtual source is a capture device the app creates itself; it is not a microphone the user plugged in. */
export function isAppSystemAudioSource(device: Pick<MediaDeviceInfo, 'kind' | 'label'>): boolean {
  return device.kind === 'audioinput' && device.label.includes(SYSTEM_AUDIO_SOURCE_LABEL);
}

/**
 * The device list as the hot-plug handler compares it, without the virtual
 * source: that device comes and goes with a share and is no change the user
 * made. groupId and label are part of it because a change of the OS default
 * keeps every deviceId (the `default` entry included) and only relabels the
 * `default` entry, and the handler must still follow it.
 */
export function userDevicesSignature(devices: readonly MediaDeviceInfo[]): string {
  return devices
    .filter((d) => !isAppSystemAudioSource(d))
    .map((d) => JSON.stringify([d.kind, d.deviceId, d.groupId, d.label]))
    .sort()
    .join('\n');
}

/** Whether the scope the config asks for differs from the one the source carries. */
export function systemAudioScopeChanged(from: SystemAudioScope, to: SystemAudioScope): boolean {
  if (from.kind !== to.kind) return true;
  if (from.kind === 'all') return false;
  const toApps = to as Extract<SystemAudioScope, { kind: 'apps' }>;
  if (from.apps.length !== toApps.apps.length) return true;
  const keys = (apps: SystemAudioApp[]) => apps.map((app) => JSON.stringify(app.match)).sort();
  return JSON.stringify(keys(from.apps)) !== JSON.stringify(keys(toApps.apps));
}
