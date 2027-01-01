/** Minimal `AudioManager` surface used by the `devicechange` recovery pass. */
export interface DeviceChangeRecoveryAudio {
  hasActiveStream(): boolean;
  setInputDevice(deviceId: string): Promise<unknown>;
  setOutputDevice(deviceId: string): Promise<void>;
  setStreamOutputDevice(deviceId: string): Promise<void>;
}

interface DeviceChangeRecoveryState {
  inputDeviceId: string;
  outputDeviceId: string;
  /** Raw persisted stream sink id. The follow-voice sentinel is passed
   *  through unchanged: `AudioManager.setStreamOutputDevice` resolves it
   *  against the current voice output at apply time. */
  streamOutputDeviceId: string;
}

/**
 * Recovery pass run on every `devicechange` event (after stale persisted
 * ids have been pruned by `voiceStore.pruneStaleDevices`).
 *
 * Input: re-acquire the live mic stream only when the chosen input is
 * `'default'` AND a stream is already live. Chromium does NOT migrate an
 * existing `getUserMedia` track to the new OS-default — it stays bound to
 * the device that was default at acquisition time. Setting the input again
 * with `'default'` triggers a fresh `getUserMedia`, which picks up the new
 * default; the downstream `syncMic` effect republishes. A concrete input
 * id stays bound correctly, so it is left alone.
 *
 * Output: re-apply BOTH sinks with their persisted ids, not just when an
 * id is `'default'`. An OS-level device removal can drop a context's
 * `setSinkId` binding while the context keeps running, and
 * `pruneStaleDevices` cannot always confirm the device is gone (labels
 * hidden pre-permission, enumeration failure). Re-issuing `setSinkId`
 * with the desired id is harmless, so re-applying unconditionally
 * re-binds a dropped sink without disturbing a healthy one (per the
 * Web Audio spec, re-applying the *current* id returns immediately, so
 * this only helps when the binding was actually dropped). The two
 * buses are independent: each context keeps its own sink binding.
 *
 * All failures are swallowed: a `setSinkId` rejection (e.g. Safari has
 * no `AudioContext.setSinkId`) must not abort the rest of the pass.
 */
export async function reacquireLiveStream(
  am: DeviceChangeRecoveryAudio,
  state: DeviceChangeRecoveryState,
): Promise<void> {
  if (state.inputDeviceId === 'default' && am.hasActiveStream()) {
    try { await am.setInputDevice('default'); } catch { /* serialized chain handles errors */ }
  }
  try { await am.setOutputDevice(state.outputDeviceId); } catch { /* setSinkId may not exist on Safari */ }
  try { await am.setStreamOutputDevice(state.streamOutputDeviceId); } catch { /* setSinkId may not exist on Safari */ }
}
