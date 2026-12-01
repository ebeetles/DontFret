// Microphone capture for the note listener: raw mono samples via an AudioWorklet (no
// echo cancellation / noise suppression / auto gain: those are tuned for speech and eat
// guitar notes). Audio never leaves the browser.

export class MicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MicError';
  }
}

// Batches 128-sample render quanta into 1024-sample chunks before posting to the main thread.
const WORKLET = `
class DfTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('df-tap', DfTap);
`;

export class MicInput {
  private constructor(
    readonly ctx: AudioContext,
    private stream: MediaStream,
    private node: AudioWorkletNode,
  ) {}

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  /** Asks for the microphone; `onSamples` gets mono chunks with their capture time (performance.now clock). */
  static async start(onSamples: (samples: Float32Array, endTimeMs: number) => void): Promise<MicInput> {
    if (!window.isSecureContext) throw new MicError('The microphone only works on a secure page (https:// or localhost).');
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
      throw new MicError("This browser can't listen to a microphone.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
        video: false,
      });
    } catch (e) {
      const name = (e as DOMException).name;
      throw new MicError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone access was blocked. Allow it from the icon in the address bar, then choose "When I play it" again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No microphone was found.'
            : name === 'NotReadableError'
              ? 'The microphone is busy in another app.'
              : "Couldn't start the microphone.",
      );
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const src = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'df-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      // Keep the node pulled by the graph without sending the mic to the speakers.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(node).connect(mute).connect(ctx.destination);
      const latencyMs = ((ctx.baseLatency || 0) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)) * 500;
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => onSamples(ev.data, performance.now() - latencyMs);
      if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
      return new MicInput(ctx, stream, node);
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      throw e instanceof MicError ? e : new MicError(`Couldn't start audio processing (${(e as Error).message}).`);
    }
  }

  stop(): void {
    this.node.port.onmessage = null;
    this.node.disconnect();
    this.stream.getTracks().forEach((t) => t.stop());
    void this.ctx.close();
  }
}
