import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@sapphi-red/web-noise-suppressor', () => ({
  RnnoiseWorkletNode: class {}, loadRnnoise: vi.fn(),
}));
import { AudioManager } from './AudioManager';
import { STREAM_OUTPUT_FOLLOW_VOICE } from '../utils/outputDeviceIds';

interface FakeNode {
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  gain?: FakeParam;
  threshold?: FakeParam;
  knee?: FakeParam;
  ratio?: FakeParam;
  attack?: FakeParam;
  release?: FakeParam;
}

interface FakeParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
}

function makeFakeParam(value: number): FakeParam {
  return {
    value,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

function makeFakeContext() {
  const node = (): FakeNode => ({ connect: vi.fn(), disconnect: vi.fn() });
  const ctx = {
    state: 'running',
    currentTime: 0,
    destination: node(),
    sampleRate: 48000,
    createGain: () => ({ ...node(), gain: makeFakeParam(1) }),
    createDynamicsCompressor: () => ({
      ...node(),
      threshold: makeFakeParam(0),
      knee: makeFakeParam(0),
      ratio: makeFakeParam(1),
      attack: makeFakeParam(0),
      release: makeFakeParam(0),
    }),
    createAnalyser: () => ({ ...node(), fftSize: 256, frequencyBinCount: 128 }),
    createMediaStreamDestination: () => ({ ...node(), stream: { getAudioTracks: () => [] } }),
    createMediaStreamSource: () => node(),
    createOscillator: vi.fn(() => ({ ...node(), frequency: makeFakeParam(0), start: vi.fn(), stop: vi.fn() })),
    createChannelMerger: () => node(),
    audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
    resume: vi.fn(async () => { ctx.state = 'running'; }),
    setSinkId: vi.fn().mockResolvedValue(undefined),
    onstatechange: null as (() => void) | null,
  };
  return ctx;
}

describe('AudioManager stream output bus', () => {
  const am = AudioManager.getInstance();
  const state = am as unknown as {
    ctx: ReturnType<typeof makeFakeContext> | null;
    streamCtx: ReturnType<typeof makeFakeContext> | null;
    masterBoost: FakeNode | null;
    streamMasterBoost: FakeNode | null;
    streamKeepAliveOscillator: FakeNode | null;
    desiredOutputDeviceId: string;
    desiredStreamOutputDeviceId: string;
    isInitialized: boolean;
    outputApplyChain: Promise<void>;
    streamApplyChain: Promise<void>;
  };

  // Applies are enqueued on a promise chain, so drain pending microtasks
  // before asserting on setSinkId calls made by ensure*Context().
  const flushApplies = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  beforeEach(() => {
    state.ctx = null;
    state.streamCtx = null;
    state.masterBoost = null;
    state.streamMasterBoost = null;
    state.streamKeepAliveOscillator = null;
    state.desiredOutputDeviceId = 'default';
    state.desiredStreamOutputDeviceId = STREAM_OUTPUT_FOLLOW_VOICE;
    state.isInitialized = false;
    state.outputApplyChain = Promise.resolve();
    state.streamApplyChain = Promise.resolve();
    vi.stubGlobal('AudioContext', class {
      constructor() { return makeFakeContext(); }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('routes voice and stream outputs through separate contexts', async () => {
    // Both setters defer until their context exists; create both first.
    am.ensureContext();
    am.ensureStreamContext();
    // Pin the stream bus to its own device first: while it follows the
    // voice output, a voice change legitimately reaches the stream context.
    await am.setStreamOutputDevice('stream-speakers');
    await am.setOutputDevice('voice-speakers');

    expect(state.ctx).not.toBeNull();
    expect(state.streamCtx).not.toBeNull();
    expect(state.ctx).not.toBe(state.streamCtx);
    expect(state.ctx!.setSinkId).toHaveBeenCalledWith('voice-speakers');
    expect(state.streamCtx!.setSinkId).toHaveBeenCalledWith('stream-speakers');
    // Each context only ever received its own device.
    expect(state.ctx!.setSinkId).not.toHaveBeenCalledWith('stream-speakers');
    expect(state.streamCtx!.setSinkId).not.toHaveBeenCalledWith('voice-speakers');
  });

  it('maps "default" to an empty sink id on both buses', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await am.setOutputDevice('default');
    await am.setStreamOutputDevice('default');

    expect(state.ctx!.setSinkId).toHaveBeenCalledWith('');
    expect(state.streamCtx!.setSinkId).toHaveBeenCalledWith('');
  });

  it('follows the voice output device while the stream bus is on follow-voice', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await am.setStreamOutputDevice(STREAM_OUTPUT_FOLLOW_VOICE);
    await am.setOutputDevice('voice-speakers');

    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('voice-speakers');
  });

  it('updates the stream sink while the voice device switch is still pending', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await flushApplies();
    state.ctx!.setSinkId.mockReturnValue(new Promise<void>(() => {}));

    void am.setOutputDevice('voice-speakers');
    await flushApplies();

    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('voice-speakers');
  });

  it('follows the voice output device when the stream context is created after the voice device', async () => {
    am.ensureContext();
    await am.setOutputDevice('voice-speakers');

    am.ensureStreamContext();
    await flushApplies();

    expect(state.streamCtx!.setSinkId).toHaveBeenCalledWith('voice-speakers');
  });

  it('maps follow-voice to an empty sink id when the voice output is the system default', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await am.setStreamOutputDevice(STREAM_OUTPUT_FOLLOW_VOICE);
    await am.setOutputDevice('default');

    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('');
  });

  it('stops following the voice output once a concrete stream device is chosen', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await am.setStreamOutputDevice(STREAM_OUTPUT_FOLLOW_VOICE);
    await am.setStreamOutputDevice('stream-speakers');
    const streamCalls = state.streamCtx!.setSinkId.mock.calls.length;

    await am.setOutputDevice('voice-speakers');

    expect(state.streamCtx!.setSinkId.mock.calls.length).toBe(streamCalls);
    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('stream-speakers');
  });

  it('resumes the stream context from resumeContext when it exists and is suspended', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    state.streamCtx!.state = 'suspended';

    await am.resumeContext();

    expect(state.streamCtx!.resume).toHaveBeenCalledTimes(1);
  });

  it('does not create the stream context from resumeContext', async () => {
    am.ensureContext();

    await am.resumeContext();

    expect(state.streamCtx).toBeNull();
  });

  it('does not wait for the stream context when resuming', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    state.streamCtx!.state = 'suspended';
    // A stream resume() that never settles (e.g. blocked by an autoplay
    // policy) must not hang callers that only need the voice context.
    state.streamCtx!.resume.mockReturnValue(new Promise<void>(() => {}));

    await am.resumeContext();

    expect(state.streamCtx!.resume).toHaveBeenCalledTimes(1);
  });

  it('resumes stream audio in the same gesture even when the voice resume stays pending', () => {
    am.ensureContext();
    am.ensureStreamContext();
    state.ctx!.state = 'suspended';
    state.streamCtx!.state = 'suspended';
    state.ctx!.resume.mockReturnValue(new Promise<void>(() => {}));

    void am.resumeContext();

    expect(state.ctx!.resume).toHaveBeenCalledOnce();
    expect(state.streamCtx!.resume).toHaveBeenCalledOnce();
  });

  it('defers the stream sink until the stream context exists', async () => {
    // No context yet: the preference is remembered, nothing is applied.
    await am.setStreamOutputDevice('stream-speakers');
    expect(state.streamCtx).toBeNull();

    // First use creates the context and applies the pending preference.
    const ctx = am.ensureStreamContext();
    expect(ctx).toBe(state.streamCtx);
    await flushApplies();
    expect(state.streamCtx!.setSinkId).toHaveBeenCalledWith('stream-speakers');
  });

  it('re-applies the stream sink after resume', async () => {
    am.ensureStreamContext();
    await am.setStreamOutputDevice('stream-speakers');
    const callsBefore = state.streamCtx!.setSinkId.mock.calls.length;

    state.streamCtx!.state = 'suspended';
    await am.resumeStreamContext();

    expect(state.streamCtx!.resume).toHaveBeenCalledTimes(1);
    expect(state.streamCtx!.setSinkId.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('stream-speakers');
  });

  it('re-applies the voice sink after resume', async () => {
    am.ensureContext();
    await am.setOutputDevice('voice-speakers');
    const callsBefore = state.ctx!.setSinkId.mock.calls.length;

    state.ctx!.state = 'suspended';
    await am.resumeContext();

    expect(state.ctx!.resume).toHaveBeenCalledTimes(1);
    expect(state.ctx!.setSinkId.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(state.ctx!.setSinkId).toHaveBeenLastCalledWith('voice-speakers');
  });

  it('defers voice routing until resume and plays the test tone while the switch is pending', async () => {
    const voice = makeFakeContext();
    voice.state = 'suspended';
    voice.setSinkId.mockReturnValue(new Promise<void>(() => {}));
    vi.stubGlobal('AudioContext', class {
      constructor() { return voice; }
    });

    await am.setOutputDevice('voice-speakers');
    am.ensureContext();
    await flushApplies();
    expect(voice.setSinkId).not.toHaveBeenCalled();

    await am.playTestTone();

    expect(voice.resume).toHaveBeenCalledOnce();
    expect(voice.setSinkId).toHaveBeenCalledExactlyOnceWith('voice-speakers');
    expect(voice.createOscillator).toHaveBeenCalledTimes(2);
  });

  it('keeps the voice bus untouched when only the stream device changes', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    await am.setOutputDevice('voice-speakers');
    const voiceCalls = state.ctx!.setSinkId.mock.calls.length;

    await am.setStreamOutputDevice('stream-speakers');

    expect(state.ctx!.setSinkId.mock.calls.length).toBe(voiceCalls);
    expect(state.streamCtx!.setSinkId).toHaveBeenCalledWith('stream-speakers');
  });

  it('retries a transiently rejected setSinkId instead of leaving the previous sink', async () => {
    am.ensureContext();
    am.ensureStreamContext();
    // Drain the init applies (desired ids are still the defaults) so the
    // one-shot mocks below only see the picks under test. Pin the stream
    // bus to a concrete device first so setOutputDevice does not also
    // re-apply the stream sink while it follows the voice output.
    await flushApplies();
    await am.setStreamOutputDevice('stream-speakers');
    state.ctx!.setSinkId.mockClear();
    state.streamCtx!.setSinkId.mockClear();
    state.ctx!.setSinkId
      .mockRejectedValueOnce(new Error('NotFoundError: device not found'))
      .mockResolvedValueOnce(undefined);
    state.streamCtx!.setSinkId
      .mockRejectedValueOnce(new Error('NotFoundError: device not found'))
      .mockResolvedValueOnce(undefined);

    await am.setOutputDevice('voice-speakers');
    await am.setStreamOutputDevice('stream-speakers');

    expect(state.ctx!.setSinkId).toHaveBeenCalledTimes(2);
    expect(state.ctx!.setSinkId).toHaveBeenLastCalledWith('voice-speakers');
    expect(state.streamCtx!.setSinkId).toHaveBeenCalledTimes(2);
    expect(state.streamCtx!.setSinkId).toHaveBeenLastCalledWith('stream-speakers');
  });

  it('gives up after retries but keeps the desired id for the next apply', async () => {
    am.ensureContext();
    // Drain the init apply (desired id is still 'default') so the
    // rejection mock only sees the pick under test.
    await flushApplies();
    state.ctx!.setSinkId.mockClear();
    state.ctx!.setSinkId.mockRejectedValue(new Error('NotFoundError: device not found'));

    await am.setOutputDevice('voice-speakers');

    expect(state.ctx!.setSinkId).toHaveBeenCalledTimes(3);

    state.ctx!.setSinkId.mockResolvedValue(undefined);
    await am.setOutputDevice('voice-speakers');

    expect(state.ctx!.setSinkId).toHaveBeenLastCalledWith('voice-speakers');
  });

  it('serializes applies so a stale apply cannot clobber a newer pick', async () => {
    am.ensureContext();
    // Drain the init apply so the one-shot mock only sees the picks under test.
    await flushApplies();
    state.ctx!.setSinkId.mockClear();
    let releaseFirst: (() => void) | null = null;
    state.ctx!.setSinkId
      .mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve; }))
      .mockResolvedValue(undefined);

    const first = am.setOutputDevice('first-speakers');
    const second = am.setOutputDevice('second-speakers');
    // The first apply is enqueued on the chain; wait until its mock is
    // actually invoked before releasing it.
    await vi.waitFor(() => expect(releaseFirst).not.toBeNull());
    releaseFirst!();
    await Promise.all([first, second]);

    expect(state.ctx!.setSinkId).toHaveBeenLastCalledWith('second-speakers');
  });

  it('exposes distinct master outputs for the two buses', () => {
    expect(am.getMasterOutput()).toBe(state.masterBoost);
    expect(am.getStreamMasterOutput()).toBe(state.streamMasterBoost);
    expect(am.getMasterOutput()).not.toBe(am.getStreamMasterOutput());
  });

  it('starts a keep-alive oscillator on the stream context', () => {
    am.ensureStreamContext();

    expect(state.streamKeepAliveOscillator).not.toBeNull();
    expect(state.streamCtx!.createOscillator).toHaveBeenCalled();
  });

  it('notifies stream-resume subscribers when the stream context runs, not voice subscribers', () => {
    const onStream = vi.fn();
    const onVoice = vi.fn();
    const unsubscribeStream = am.onStreamResumed(onStream);
    am.onResumed(onVoice);

    am.ensureStreamContext();
    state.streamCtx!.state = 'running';
    state.streamCtx!.onstatechange!();

    expect(onStream).toHaveBeenCalledTimes(1);
    expect(onVoice).not.toHaveBeenCalled();

    unsubscribeStream();
    state.streamCtx!.onstatechange!();
    expect(onStream).toHaveBeenCalledTimes(1);
  });

  it('plays the test tone on the requested bus', async () => {
    await am.playTestTone('stream');
    expect(state.streamCtx).not.toBeNull();
    expect(state.streamCtx!.createOscillator).toHaveBeenCalled();
    expect(state.ctx).toBeNull();

    await am.playTestTone();
    expect(state.ctx).not.toBeNull();
    expect(state.ctx!.createOscillator).toHaveBeenCalled();
  });
});
