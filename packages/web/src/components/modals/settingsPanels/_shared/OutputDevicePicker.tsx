import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AudioManager } from '../../../../audio/AudioManager';
import { useAudioDevices } from '../../../../hooks/useAudioDevices';
import { STREAM_OUTPUT_FOLLOW_VOICE } from '../../../../utils/outputDeviceIds';
import { DropdownItem } from './SettingsPickerPrimitives';

/**
 * Feature-detect per-context output routing support. The app routes audio
 * via `AudioContext.setSinkId` (one context per bus), never via
 * `HTMLMediaElement.setSinkId` — the two APIs have different support
 * matrices: `AudioContext.setSinkId` is Chrome/Edge 110+ only, while
 * Firefox 116+ and Safari 18.4+ only have the `HTMLMediaElement` variant,
 * which cannot route a Web Audio graph. Only the AudioContext variant is
 * checked here. When it is absent, the OS routes audio (Bluetooth menu,
 * etc.) and an in-app picker would be non-functional.
 *
 * Cached at module level since support cannot change within a page lifetime.
 */
let cachedPlatformSupportsSinkSelection: boolean | null = null;
function platformSupportsSinkSelection(): boolean {
  if (cachedPlatformSupportsSinkSelection !== null) return cachedPlatformSupportsSinkSelection;
  if (typeof window === 'undefined') {
    cachedPlatformSupportsSinkSelection = false;
    return false;
  }
  const AudioContextClass = window.AudioContext
    || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const supported = !!AudioContextClass && 'setSinkId' in AudioContextClass.prototype;
  cachedPlatformSupportsSinkSelection = supported;
  return supported;
}

interface OutputDevicePickerProps {
  /** Persisted device id for this bus ('default' = system default). */
  deviceId: string;
  onSelect: (deviceId: string) => void;
  /** Which AudioManager bus the selection applies to. */
  bus: 'voice' | 'stream';
  /** Which set of picker strings to use. */
  i18nPrefix: 'voice.output' | 'voice.streamOutput';
}

/** Literal key table per prefix — `t` is typed on the catalog, so dynamic
 * template keys are not allowed. */
const PICKER_KEYS = {
  'voice.output': {
    checkingAccess: 'voice.output.checkingAccess',
    systemDefault: 'voice.output.device.systemDefault',
    unsupported: 'voice.output.device.unsupported',
    permissionDescription: 'voice.output.permissionPrompt.description',
    permissionEnable: 'voice.output.permissionPrompt.enable',
  },
  'voice.streamOutput': {
    checkingAccess: 'voice.streamOutput.checkingAccess',
    followVoice: 'voice.streamOutput.device.followVoice',
    systemDefault: 'voice.streamOutput.device.systemDefault',
    unsupported: 'voice.streamOutput.device.unsupported',
    permissionDescription: 'voice.streamOutput.permissionPrompt.description',
    permissionEnable: 'voice.streamOutput.permissionPrompt.enable',
  },
} as const;

/**
 * Output-device dropdown shared by the voice and stream output sections.
 * Owns the permission gate, the `setSinkId` support detection and the
 * click-outside-to-close popover; the caller only supplies the persisted
 * id, the store setter and which AudioManager bus to apply it to.
 */
export function OutputDevicePicker({ deviceId, onSelect, bus, i18nPrefix }: OutputDevicePickerProps) {
  const { t } = useTranslation(['settings', 'common']);
  const keys = PICKER_KEYS[i18nPrefix];
  const { permState, outputs, outputLabels, requestPermission } = useAudioDevices();

  const [listOpen, setListOpen] = useState(false);
  // Default to "supported" — only flip false if a real context exists and
  // lacks setSinkId (Firefox, Safari). Pre-context users can still pick a device;
  // AudioManager defers the actual setSinkId until the relevant context
  // exists (apply*OutputDevice early-returns when it is null, and context
  // creation re-applies the persisted ID).
  const [supportsSinkId, setSupportsSinkId] = useState(true);
  // Bumped whenever AudioManager's AudioContext transitions to 'running'.
  // Used as a dep on the supportsSinkId effect so the check re-evaluates
  // when the user joins voice after opening Settings — without this, a
  // user who opens Settings before joining voice would see an incorrect
  // "browser doesn't support setSinkId" fallback that never recovers.
  const [audioCtxGen, setAudioCtxGen] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Click-outside-to-close. Listens for both mousedown and touchstart so the
  // popover dismisses with a single tap on touch devices (iOS Safari does not
  // synthesize mousedown reliably from touch).
  useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setListOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [listOpen]);

  // Listen for AudioContext resume events so the supportsSinkId check
  // re-evaluates once the context first becomes available. The stream bus
  // has its own context and its own resume signal — the voice bus's
  // `onResumed` never fires for it.
  useEffect(() => {
    if (permState !== 'granted') return;
    const am = AudioManager.getInstance();
    const unsubscribe = bus === 'stream'
      ? am.onStreamResumed(() => setAudioCtxGen((g) => g + 1))
      : am.onResumed(() => setAudioCtxGen((g) => g + 1));
    return () => { unsubscribe(); };
  }, [permState, bus]);

  // Detect setSinkId support — Firefox and Safari do not support it on AudioContext.
  // Default state is "supported"; we only flip to false once we have a real
  // context to inspect AND it lacks the API. This avoids hiding the picker
  // from users who open Settings before joining voice (no context yet).
  useEffect(() => {
    const ctx = bus === 'stream'
      ? AudioManager.getInstance().getStreamContext()
      : AudioManager.getInstance().getContext();
    if (ctx && !('setSinkId' in ctx)) {
      setSupportsSinkId(false);
    } else {
      setSupportsSinkId(true);
    }
  }, [permState, audioCtxGen, bus]);

  if (permState === 'unknown') {
    return <div className="text-sm text-txt-tertiary">{t(keys.checkingAccess)}</div>;
  }

  // Output-device labels are gated behind microphone permission. If permission
  // is not granted we can still let the user adjust output volume + test the
  // current default, but the picker is hidden.
  const showPicker = permState === 'granted' && supportsSinkId;
  const systemDefaultLabel = t(keys.systemDefault);
  const followVoiceLabel = bus === 'stream' && 'followVoice' in keys ? t(keys.followVoice) : null;
  const selectedLabel = deviceId === STREAM_OUTPUT_FOLLOW_VOICE && followVoiceLabel !== null
    ? followVoiceLabel
    : deviceId === 'default'
      ? systemDefaultLabel
      : outputLabels.get(deviceId) ?? systemDefaultLabel;

  const handleSelect = (id: string) => {
    onSelect(id);
    const am = AudioManager.getInstance();
    // Pass the follow-voice sentinel through unchanged: AudioManager
    // resolves it against the voice output at apply time and keeps the
    // sentinel itself, so later voice changes keep following.
    (bus === 'stream' ? am.setStreamOutputDevice(id) : am.setOutputDevice(id)).catch(() => {});
    setListOpen(false);
  };

  if (showPicker) {
    return (
      <div ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setListOpen((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between rounded-md bg-surface-base hover:bg-interactive-hover transition-colors"
        >
          <span className="text-[13px] text-txt-primary truncate text-left">{selectedLabel}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"
            className={`text-txt-tertiary flex-shrink-0 ml-2 transition-transform ${listOpen ? 'rotate-90' : ''}`}>
            <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
          </svg>
        </button>
        {listOpen && (
          <div className="mt-1 rounded-md bg-surface-base border border-border-hard py-1 max-h-64 overflow-y-auto">
            {followVoiceLabel !== null && (
              <DropdownItem label={followVoiceLabel} active={deviceId === STREAM_OUTPUT_FOLLOW_VOICE} onClick={() => handleSelect(STREAM_OUTPUT_FOLLOW_VOICE)} />
            )}
            <DropdownItem label={systemDefaultLabel} active={deviceId === 'default'} onClick={() => handleSelect('default')} />
            {outputs.filter(d => d.deviceId !== 'default').map((d) => (
              <DropdownItem
                key={d.deviceId}
                label={outputLabels.get(d.deviceId) ?? d.deviceId}
                active={deviceId === d.deviceId}
                onClick={() => handleSelect(d.deviceId)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (permState === 'granted' && !supportsSinkId) {
    return (
      <div className="text-xs text-txt-tertiary">
        {t(keys.unsupported)}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="text-xs text-txt-tertiary">
        {t(keys.permissionDescription)}
      </div>
      <button
        onClick={() => { requestPermission().catch(() => {}); }}
        className="text-[13px] px-3 py-2 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white font-medium transition-colors"
      >
        {t(keys.permissionEnable)}
      </button>
    </div>
  );
}

/**
 * Hard gate for sections that only make sense with per-context output
 * routing (the stream section): if the browser cannot route audio
 * per-context at all (no `AudioContext.setSinkId` — Firefox, Safari),
 * hide the section. Users adjust output via OS controls (Bluetooth menu,
 * etc.). The voice section is not gated on this: its volume slider and
 * test button work without it, and only its picker is gated (inside
 * `OutputDevicePicker`).
 * This check is module-level cached; for a given page lifetime the function
 * always returns the same value, so hook order downstream is stable.
 */
export function platformSupportsOutputSelection(): boolean {
  return platformSupportsSinkSelection();
}
