// Karplus–Strong plucked strings: test signals for the listener, and the "sound" of the demo
// mode's simulated hand.
import { midiToHz } from './listener';

/** Deterministic noise so tests are reproducible. */
function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** One plucked string at MIDI pitch `midi`, `durationS` long. */
export function pluck(midi: number, sampleRate: number, durationS: number, seed = 1, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.round(durationS * sampleRate));
  // Averaging each sample with the next shortens the loop by half a sample; compensate.
  const period = Math.max(2, Math.round(sampleRate / midiToHz(midi) + 0.5));
  const buf = new Float32Array(period);
  const rnd = noise(seed);
  // Slightly low-passed noise burst sounds more like a pick than a hammer.
  let prev = 0;
  for (let i = 0; i < period; i++) {
    prev = 0.6 * rnd() + 0.4 * prev;
    buf[i] = prev;
  }
  const decay = 0.996 + Math.min(0.0035, midi > 60 ? 0 : (60 - midi) * 0.00012);
  let idx = 0;
  for (let n = 0; n < out.length; n++) {
    const next = (idx + 1) % period;
    const y = decay * 0.5 * (buf[idx] + buf[next]);
    out[n] = buf[idx] * amplitude;
    buf[idx] = y;
    idx = next;
  }
  // Fade the tail: a real string never stops dead, and a hard cut sounds like a new pluck.
  const fade = Math.min(out.length, Math.round(0.03 * sampleRate));
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** A strummed chord: strings low → high, `strumMs` apart. */
export function strum(midis: readonly number[], sampleRate: number, durationS: number, strumMs = 12, seed = 7): Float32Array {
  const out = new Float32Array(Math.round(durationS * sampleRate));
  const gain = 0.8 / Math.max(1, Math.sqrt(midis.length));
  [...midis].sort((a, b) => a - b).forEach((m, i) => {
    const offset = Math.round((i * strumMs * sampleRate) / 1000);
    const s = pluck(m, sampleRate, durationS, seed + i * 31, gain);
    for (let k = 0; k + offset < out.length; k++) out[k + offset] += s[k];
  });
  return out;
}

/**
 * Stand-in for a microphone in demo mode: the simulated hand "plays" what it frets, and the
 * listener reads this stream in real time just as it would read the mic. Optionally audible.
 */
export class SimulatedAudio {
  readonly sampleRate = 48000;
  private voices: { buf: Float32Array; pos: number }[] = [];
  private rnd = noise(99);
  private out: AudioContext | null = null;

  constructor(private audible: boolean) {}

  /** Strum these pitches (an all-muted beat gets a short percussive thump). */
  play(midis: readonly number[]): void {
    const buf = midis.length ? strum(midis, this.sampleRate, 1.4, 12, Math.floor(this.rnd() * 1e6) >>> 0) : strum([40, 45, 50, 55], this.sampleRate, 0.06);
    // Re-strumming (and lifting the fretting fingers) stops what was ringing: fade it out fast.
    const fade = Math.round(0.04 * this.sampleRate);
    for (const v of this.voices) {
      const end = Math.min(v.buf.length, v.pos + fade);
      for (let i = v.pos; i < end; i++) v.buf[i] *= 1 - (i - v.pos) / fade;
      v.buf = v.buf.subarray(0, end);
    }
    this.voices.push({ buf, pos: 0 });
    if (this.audible) {
      try {
        this.out ??= new AudioContext();
        const ab = this.out.createBuffer(1, buf.length, this.sampleRate);
        ab.copyToChannel(buf as Float32Array<ArrayBuffer>, 0);
        const src = this.out.createBufferSource();
        const gain = this.out.createGain();
        gain.gain.value = 0.35;
        src.buffer = ab;
        src.connect(gain).connect(this.out.destination);
        src.start();
      } catch {
        this.audible = false; // no audio output: the listener still gets the samples
      }
    }
  }

  /** The next `n` samples of the "room": active voices plus a little hiss. */
  read(n: number): Float32Array {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.rnd() * 0.002;
    for (const v of this.voices) {
      const k = Math.min(n, v.buf.length - v.pos);
      for (let i = 0; i < k; i++) out[i] += v.buf[v.pos + i];
      v.pos += k;
    }
    this.voices = this.voices.filter((v) => v.pos < v.buf.length);
    return out;
  }

  close(): void {
    void this.out?.close();
  }
}
