import { Track, type LocalTrackPublication, type Room, type VideoCaptureOptions } from 'livekit-client';
import { useVoiceStore, type ActiveDmCall } from '../stores/voiceStore';
import { useUIStore } from '../stores/uiStore';
import { getActiveRoom, handleScreenSharePauseAction } from '../hooks/useLiveKit';
import { wsSend } from '../hooks/useWebSocket';
import { getChannelOrigin, getMyUserIdForOrigin, useSpaceStore } from '../stores/spaceStore';
import { broadcastVoiceStatus, broadcastDeafenViaLiveKit, preArmMicrophone } from './voice';
import { dmCallOrigin, dmCallRoomKey, sendDmCallEnd } from './dmCall';
import { CAMERA_PRESET, stopScreenShare } from './screenShare';
import { openScreenShareSetup } from '../stores/screenShareSetupStore';

// Older clients leave an unnamed, muted publication when they turn their camera off.
export const CAMERA_TRACK_NAME = 'camera';
const cameraActions = new WeakSet<Room>();
const cameraUpdates = new WeakMap<Room, Promise<unknown>>();
const afkMedia = new WeakMap<Room, {
  camera?: LocalTrackPublication;
  screenCapture?: MediaStreamTrack;
}>();

// Any path that clears `afkPreviousAudio` (the AFK button, push-to-talk, an
// unmute/undeafen, leaving the channel) must resume the paused media. The
// store calls `resumeAfkMedia` (imported here) directly at every such clear
// site, so the mute/deafen/AFK handlers never call it themselves — no path
// can miss it or double it.

export function queueCameraUpdate<T>(room: Room, update: () => Promise<T>): Promise<T> {
  const pending = cameraUpdates.get(room);
  const next = pending ? pending.catch(() => {}).then(update) : update();
  cameraUpdates.set(room, next);
  const clear = () => {
    if (cameraUpdates.get(room) === next) cameraUpdates.delete(room);
  };
  void next.then(clear, clear);
  return next;
}

export async function stopCamera(room: Room): Promise<void> {
  const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
  if (track) await room.localParticipant.unpublishTrack(track, true);
  if (room !== getActiveRoom() || !useVoiceStore.getState().isCameraOn) return;
  useVoiceStore.setState({ isCameraOn: false });
  broadcastVoiceStatus();
}

/**
 * Toggle mute. Respects space-mute/deafen guards.
 * Extracted from VoiceControlBar so keybinds and buttons share the same logic.
 */
export function handleMuteAction(isSpaceMuted: boolean, isSpaceDeafened: boolean): void {
  if (isSpaceMuted || isSpaceDeafened) return;
  const { isDeafened: wasDeafened, toggleMic } = useVoiceStore.getState();
  toggleMic();
  broadcastVoiceStatus();
  if (wasDeafened && !useVoiceStore.getState().isDeafened) {
    broadcastDeafenViaLiveKit();
  }
  // Resuming paused media happens at the store's afkPreviousAudio clear sites
  // (resumePausedAfkMedia), which also covers the setMuted/toggleDeafen paths.
}

/**
 * Toggle deafen. Respects space-deafen guard.
 */
export function handleDeafenAction(isSpaceDeafened: boolean): void {
  if (isSpaceDeafened) return;
  const { toggleDeafen } = useVoiceStore.getState();
  toggleDeafen();
  broadcastVoiceStatus();
  broadcastDeafenViaLiveKit();
  // Resuming paused media happens at the store's afkPreviousAudio clear sites
  // (resumePausedAfkMedia), which also covers the setMuted/toggleMic paths.
}

export async function handleAfkAction(): Promise<void> {
  const voice = useVoiceStore.getState();
  if (!voice.currentVoiceChannelId || voice.activeDmCall) return;
  const wasAfk = voice.afkPreviousAudio !== null;
  voice.toggleAfk();
  broadcastVoiceStatus();
  broadcastDeafenViaLiveKit();
  if (wasAfk) {
    // Exiting AFK: the store's clear site already called resumeAfkMedia.
    return;
  }

  const room = getActiveRoom();
  if (!room) return;
  const previous = afkMedia.get(room);
  const camera = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const screen = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
  const screenCapture = screen?.track?.mediaStreamTrack;
  // A new AFK click can land while the previous resume is still queued.
  // Keep the original media in that case, even if it is still muted.
  afkMedia.set(room, {
    camera: camera && (!camera.isMuted || previous?.camera === camera) ? camera : undefined,
    screenCapture: screen && (!screen.isMuted || previous?.screenCapture === screenCapture) ? screenCapture : undefined,
  });

  await Promise.all([
    handleCameraPauseAction(true).catch((err: unknown) => {
      console.error('[voiceActions] Failed to pause camera:', err);
      if (room === getActiveRoom() && useVoiceStore.getState().afkPreviousAudio) {
        return queueCameraUpdate(room, () => stopCamera(room)).catch(console.error);
      }
    }),
    handleScreenSharePauseAction(true),
  ]);
}

export async function resumeAfkMedia(): Promise<void> {
  const room = getActiveRoom();
  if (!room) return;
  const media = afkMedia.get(room);
  if (!media) return;

  try {
    const camera = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const screenCapture = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track?.mediaStreamTrack;
    await Promise.all([
      media.camera && media.camera === camera ? handleCameraPauseAction(false) : undefined,
      media.screenCapture && media.screenCapture === screenCapture ? handleScreenSharePauseAction(false) : undefined,
    ]);
  } catch (err) {
    console.error('[voiceActions] Failed to resume media after AFK:', err);
  } finally {
    if (afkMedia.get(room) === media) afkMedia.delete(room);
  }
}

/**
 * The space mute and deafen a moderator holds on the user in the voice
 * channel they are in. Both false outside a voice channel (a DM call).
 */
function getSpaceEnforcementState(): { isSpaceMuted: boolean; isSpaceDeafened: boolean } {
  const { currentVoiceChannelId, spaceMutedUserIds, spaceDeafenedUserIds } = useVoiceStore.getState();
  if (!currentVoiceChannelId) return { isSpaceMuted: false, isSpaceDeafened: false };
  const myId = getMyUserIdForOrigin(getChannelOrigin(currentVoiceChannelId));
  const spaceId = useSpaceStore.getState().channelToSpaceMap.get(currentVoiceChannelId);
  const spaceKey = spaceId && myId ? `${spaceId}:${myId}` : '';
  return {
    isSpaceMuted: spaceMutedUserIds.has(spaceKey),
    isSpaceDeafened: spaceDeafenedUserIds.has(spaceKey),
  };
}

/**
 * Toggle mute from a control that does not track the space restrictions
 * itself (the mobile call screens, the keybinds): the same path as the
 * desktop control bar, broadcast included.
 */
export function toggleMuteFromControl(): void {
  const { isSpaceMuted, isSpaceDeafened } = getSpaceEnforcementState();
  handleMuteAction(isSpaceMuted, isSpaceDeafened);
}

/** Toggle deafen from a control that does not track the space restrictions itself. */
export function toggleDeafenFromControl(): void {
  handleDeafenAction(getSpaceEnforcementState().isSpaceDeafened);
}

/**
 * Toggle camera. Requires LiveKit room. Sole canonical camera-toggle path —
 * the voice-bar button, mobile button, and keybind all funnel through here.
 */
export async function handleCameraAction(): Promise<void> {
  const room = getActiveRoom();
  const { isCameraOn, afkPreviousAudio } = useVoiceStore.getState();
  if (!room || cameraActions.has(room) || (afkPreviousAudio && !isCameraOn)) return;
  cameraActions.add(room);
  try {
    if (isCameraOn) {
      await queueCameraUpdate(room, () => stopCamera(room));
      return;
    }
    const cameraDeviceId = useVoiceStore.getState().cameraDeviceId;
    const captureOpts: VideoCaptureOptions = {
      resolution: CAMERA_PRESET.resolution,
      frameRate: CAMERA_PRESET.encoding.maxFramerate,
    };
    if (cameraDeviceId) captureOpts.deviceId = cameraDeviceId;
    const publication = await room.localParticipant.setCameraEnabled(true, captureOpts, {
      name: CAMERA_TRACK_NAME,
      videoCodec: CAMERA_PRESET.codec,
      videoEncoding: CAMERA_PRESET.encoding,
      simulcast: true,
    });
    if (!publication || room !== getActiveRoom()) return;
    if (useVoiceStore.getState().afkPreviousAudio) {
      try {
        await publication.mute();
      } catch {
        await stopCamera(room);
        return;
      }
    }
    if (room !== getActiveRoom()) return;
    useVoiceStore.setState({ isCameraOn: true });
    broadcastVoiceStatus();
  } catch (err) {
    console.error('[voiceActions] Failed to toggle camera:', err);
  } finally {
    cameraActions.delete(room);
  }
}

export async function handleCameraPauseAction(paused: boolean): Promise<void> {
  const room = getActiveRoom();
  if (!room || !useVoiceStore.getState().isCameraOn) return;

  const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
  if (publication?.trackName !== CAMERA_TRACK_NAME || !publication.track) return;

  await queueCameraUpdate(room, async () => {
    if (room !== getActiveRoom() || room.localParticipant.getTrackPublication(Track.Source.Camera) !== publication) return;
    if (publication.isMuted === paused || (!paused && useVoiceStore.getState().afkPreviousAudio)) return;
    if (paused) await publication.mute();
    else await publication.unmute();
  });
}

/**
 * Screen-share button/keybind action. Idle → opens the setup screen (source +
 * quality, then "Start stream"); live → stops the share. Starting never happens
 * here: every share is staged and published from ScreenShareSetup.
 * Note: stopScreenShare manages voiceStore.isScreenSharing and broadcasts the
 * new voice status itself, so neither is repeated here.
 */
export async function handleScreenShareAction(): Promise<void> {
  const room = getActiveRoom();
  if (!room) return;
  if (!useVoiceStore.getState().isScreenSharing) {
    if (!useVoiceStore.getState().afkPreviousAudio) openScreenShareSetup();
    return;
  }
  try {
    await stopScreenShare(room);
  } catch (err) {
    console.error('[voiceActions] Failed to stop screen share:', err);
  }
}

/**
 * The DM call slots a new call would collide with. A client holds at most one
 * DM call at a time, ringing in either direction or connected; the server
 * keys the ringing room by DM, so starting while any slot is taken would
 * open a second room.
 */
type DmCallSlots = Pick<ReturnType<typeof useVoiceStore.getState>, 'outgoingCall' | 'incomingCall' | 'activeDmCall'>;

/**
 * Whether a new DM call may be started. The one rule every call button reads,
 * so the desktop and mobile headers cannot drift. Usable directly as a store
 * selector: `useVoiceStore(canStartDmCall)`.
 */
export function canStartDmCall(state: DmCallSlots): boolean {
  return state.outgoingCall === null && state.incomingCall === null && state.activeDmCall === null;
}

/** What a call button asks for besides the call itself. */
interface DmCallOptions {
  /** A video call: the camera goes on once the call has connected. */
  withCamera?: boolean;
}

/**
 * Ring the other members of `dmChannelId`. Routed to the instance that serves
 * the DM channel (`getChannelOrigin`). Returns false, sending nothing, when
 * `canStartDmCall` refuses. The microphone is armed here, inside the tap, as
 * `joinVoiceChannel` does (`preArmMicrophone`).
 */
export function startDmCall(dmChannelId: string, options: DmCallOptions = {}): boolean {
  const voice = useVoiceStore.getState();
  if (!canStartDmCall(voice)) return false;
  preArmMicrophone();
  voice.setOutgoingCall({ dmChannelId, withCamera: options.withCamera === true });
  wsSend({ type: 'dm_call_start', dmChannelId }, getChannelOrigin(dmChannelId));
  return true;
}

/**
 * Whether `dmChannelId` has a call with someone in it, as the DM's instance
 * reports it through `voice_state_update` and the `ready` voice states. A
 * member who is not in that call joins it rather than starting another
 * (`joinDmCall`). A call that is still ringing has nobody in it yet; starting
 * one there joins it on the server instead.
 */
export function isDmCallRunning(state: Pick<ReturnType<typeof useVoiceStore.getState>, 'voiceUsers'>, dmChannelId: string): boolean {
  return (state.voiceUsers.get(dmChannelId)?.length ?? 0) > 0;
}

/**
 * Connect LiveKit to the call the client just entered, within the click (iOS
 * needs the gesture for audio), and turn the camera on once connected when
 * the call was asked for with it.
 */
function connectToDmCall(call: ActiveDmCall, withCamera: boolean): void {
  const { connectFn } = useVoiceStore.getState();
  if (!connectFn) return;
  const roomKey = dmCallRoomKey(call);
  connectFn(roomKey, true)
    .then(() => {
      if (withCamera) return turnCameraOnInDmCall(roomKey);
      return undefined;
    })
    .catch((err: unknown) => {
      console.error('[voiceActions] DM call connect failed:', err);
    });
}

/**
 * Join the call already running in `dmChannelId`, the same way accepting its
 * ring does: the call becomes active here at once and LiveKit connects within
 * the click. Returns false, sending nothing, when `canStartDmCall` refuses.
 */
export function joinDmCall(dmChannelId: string, options: DmCallOptions = {}): boolean {
  const voice = useVoiceStore.getState();
  if (!canStartDmCall(voice)) return false;
  preArmMicrophone();
  // Joined through the DM's own instance: the call is named by the DM's id
  // and its hang-up goes there.
  const call: ActiveDmCall = { dmChannelId, federatedCallId: null, callOrigin: null, livekit: null };
  voice.setActiveDmCall(call);
  wsSend({ type: 'dm_call_accept', dmChannelId }, getChannelOrigin(dmChannelId));
  connectToDmCall(call, options.withCamera === true);
  return true;
}

/**
 * Answer the call ringing in. The call becomes active at once, without
 * waiting for `dm_call_accepted` (that event races with the connect's async
 * AudioContext resume), and keeps the ids and the origin the ring came with,
 * so the hang-up goes where the ring came from. The microphone is armed and
 * LiveKit connects within the tap. Returns false when nothing rings.
 */
export function acceptIncomingDmCall(): boolean {
  const voice = useVoiceStore.getState();
  const incoming = voice.incomingCall;
  if (!incoming) return false;
  preArmMicrophone();
  const call: ActiveDmCall = incoming.dmChannelId !== null
    ? { dmChannelId: incoming.dmChannelId, federatedCallId: incoming.federatedCallId, callOrigin: incoming.callOrigin, livekit: incoming.livekit }
    : { dmChannelId: null, federatedCallId: incoming.federatedCallId, callOrigin: incoming.callOrigin, livekit: incoming.livekit };
  voice.setIncomingCall(null);
  voice.setActiveDmCall(call);
  wsSend({ type: 'dm_call_accept', dmChannelId: call.dmChannelId, federatedCallId: call.federatedCallId }, dmCallOrigin(call));
  connectToDmCall(call, false);
  return true;
}

/**
 * Turn the camera on in the DM call `roomKey` names, once it is connected.
 * Does nothing when the client has left that call by then, or the camera is
 * already on.
 */
export async function turnCameraOnInDmCall(roomKey: string): Promise<void> {
  const { activeDmCall, isCameraOn } = useVoiceStore.getState();
  if (!activeDmCall || dmCallRoomKey(activeDmCall) !== roomKey || isCameraOn) return;
  if (!getActiveRoom()) return;
  await handleCameraAction();
}

/**
 * Stop ringing `dmChannelId` before anyone answered. A call this client
 * placed is hosted on the DM's own instance, so the end goes there. Returns
 * false, sending nothing, when the outgoing call belongs to another DM or
 * there is none.
 */
export function cancelOutgoingDmCall(dmChannelId: string): boolean {
  const voice = useVoiceStore.getState();
  if (voice.outgoingCall?.dmChannelId !== dmChannelId) return false;
  voice.setOutgoingCall(null);
  sendDmCallEnd({ dmChannelId, federatedCallId: null, callOrigin: null });
  return true;
}

/**
 * Connect again to the voice the client kept after LiveKit gave up
 * reconnecting: the DM call, or the voice channel. The Retry action of the
 * sidebar and the mobile mini bar.
 */
export function reconnectVoice(): void {
  const { connectFn, activeDmCall, currentVoiceChannelId } = useVoiceStore.getState();
  if (!connectFn) return;
  if (activeDmCall) void connectFn(dmCallRoomKey(activeDmCall), true);
  else if (currentVoiceChannelId) void connectFn(currentVoiceChannelId, false);
}

/**
 * Take one stream tile fullscreen, or bring it back out.
 *
 * Reuses the voice fullscreen the control bar toggles: the tile is focused
 * and `voiceFullscreen` is set, and MainContent's effect enters the browser
 * Fullscreen API on the voice container. When that tile is already the
 * focused one in fullscreen, fullscreen is left and the focus is kept, so
 * the viewer lands back on the same stream in the docked layout.
 *
 * `tileKey` is the grid tile key (`${identity}:stream`), the same value
 * `focusedParticipantId` holds.
 */
export function toggleStreamFullscreen(tileKey: string): void {
  const { voiceFullscreen, setVoiceFullscreen } = useUIStore.getState();
  const { focusedParticipantId, setFocusedParticipant } = useVoiceStore.getState();

  if (voiceFullscreen && focusedParticipantId === tileKey) {
    setVoiceFullscreen(false);
    return;
  }

  setFocusedParticipant(tileKey);
  setVoiceFullscreen(true);
}

/**
 * Disconnect from voice. Handles DM call teardown and fullscreen exit.
 */
export function handleDisconnectAction(): void {
  const voice = useVoiceStore.getState();
  const { activeDmCall, currentVoiceChannelId, disconnectFn } = voice;

  if (activeDmCall) {
    sendDmCallEnd(activeDmCall);
    voice.setActiveDmCall(null);
  } else if (currentVoiceChannelId) {
    const origin = getChannelOrigin(currentVoiceChannelId);
    wsSend({ type: 'voice_leave' }, origin);
    voice.leaveVoice();
  }

  // Tear down the LiveKit connection
  if (disconnectFn) disconnectFn();

  // Exit fullscreen if active
  const voiceFullscreen = useUIStore.getState().voiceFullscreen;
  if (voiceFullscreen) {
    useUIStore.getState().setVoiceFullscreen(false);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }
}
