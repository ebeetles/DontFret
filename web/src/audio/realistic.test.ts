// Listener tests with guitar-like sound instead of idealized Karplus–Strong strings: slightly
// inharmonic partials, varying pick position and loudness, small-room echo, fan noise and a
// laptop mic's weak lows. These found the bug where soft notes over ringing strings were missed.
import { describe, expect, it } from 'vitest';
import { midiToHz, nameToMidi, NoteListener } from './listener';

const SR = 48000;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

type StringOpts = { cents?: number; pluckPos?: number; gain?: number; dur?: number };

/** A plucked string: partials f_n = n·f0·√(1 + B n²), pick-position comb, faster decay up high. */
function guitarString(midi: number, o: StringOpts, r: () => number): Float32Array {
  const f0 = midiToHz(midi) * Math.pow(2, (o.cents ?? 0) / 1200);
  const B = midi < 52 ? 3e-4 : 1e-4; // wound strings are stiffer
  const p = o.pluckPos ?? 0.2;
  const gain = o.gain ?? 0.3;
  const out = new Float32Array(Math.round((o.dur ?? 1.2) * SR));
  for (let h = 1; h <= 20; h++) {
    const f = h * f0 * Math.sqrt(1 + B * h * h);
    if (f > 9000) break;
    const amp = (Math.abs(Math.sin(h * Math.PI * p)) / Math.pow(h, 1.1)) * gain;
    const tau = (1.6 / (1 + 0.35 * h)) * (midi < 52 ? 1.4 : 1);
    const phase = r() * 2 * Math.PI;
    for (let i = 0; i < out.length; i++) {
      const t = i / SR;
      out[i] += amp * Math.exp(-t / tau) * Math.sin(2 * Math.PI * f * t + phase) * Math.min(1, t * 400);
    }
  }
  for (let i = 0; i < 300; i++) out[i] += (r() * 2 - 1) * 0.05 * gain * (1 - i / 300); // pick noise
  const fade = Math.round(0.03 * SR);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  return out;
}

/** Mix into a small room (two feedback combs), add fan noise, record through a laptop mic (150 Hz low cut). */
function room(totalS: number, events: { atS: number; sig: Float32Array }[], seed = 5, noiseDb = -50): Float32Array {
  const out = new Float32Array(Math.round(totalS * SR));
  for (const e of events) {
    const off = Math.round(e.atS * SR);
    for (let i = 0; i < e.sig.length && i + off < out.length; i++) out[i + off] += e.sig[i];
  }
  for (const [d, g] of [[Math.round(0.029 * SR), 0.35], [Math.round(0.037 * SR), 0.3]] as const) {
    for (let i = d; i < out.length; i++) out[i] += g * out[i - d];
  }
  const a = Math.exp((-2 * Math.PI * 150) / SR);
  const r = rng(seed);
  const noise = Math.pow(10, noiseDb / 20) * 1.7;
  let px = 0;
  let py = 0;
  let pink = 0;
  for (let i = 0; i < out.length; i++) {
    const y = a * (py + out[i] - px);
    px = out[i];
    py = y;
    pink = 0.97 * pink + 0.03 * (r() * 2 - 1);
    out[i] = y + pink * noise * 6 + (r() * 2 - 1) * noise * 0.3;
  }
  return out;
}

/** Streams `sig` like the mic does; returns every onset seen (none age out) and the listener. */
function stream(sig: Float32Array, onChunk?: (l: NoteListener, now: number) => void): number[] {
  const l = new NoteListener(SR);
  const seen = new Set<number>();
  for (let i = 0; i < sig.length; i += 512) {
    const chunk = sig.subarray(i, Math.min(sig.length, i + 512));
    const now = ((i + chunk.length) / SR) * 1000;
    l.push(chunk, now);
    l.onsetTimes.forEach((t) => seen.add(t));
    onChunk?.(l, now);
  }
  return [...seen].sort((x, y) => x - y);
}

/** Step mode: ask for the current beat after every chunk, move on when heard. Returns beats completed. */
function follow(sig: Float32Array, beats: number[][]): number {
  let k = 0;
  let since = -1;
  stream(sig, (l, now) => {
    if (k < beats.length && l.take({ midis: beats[k], percussive: false }, since) !== null) {
      k++;
      since = now - 250;
    }
  });
  return k;
}

const m = (n: string) => nameToMidi(n)!;
const MELODY = ['E4', 'B3', 'G3', 'B3', 'C4', 'A3', 'E4', 'D4'].map(m);
const GAP_MS = 450;

/**
 * The melody, each note left ringing (fingerpicked on different strings), loudness varying by
 * ~8 dB around `levelDb` (0 = a normally played acoustic near a laptop, ~76% on the meter).
 */
function melody(seed: number, tuningCents: number, levelDb = 0, noiseDb = -50) {
  const r = rng(seed);
  const gain = 0.3 * Math.pow(10, levelDb / 20);
  const times = MELODY.map((_, i) => 300 + i * GAP_MS);
  const sig = room(
    0.4 + MELODY.length * (GAP_MS / 1000) + 0.8,
    MELODY.map((midi, i) => ({
      atS: times[i] / 1000,
      sig: guitarString(midi, { cents: tuningCents + (r() * 2 - 1) * 10, pluckPos: 0.15 + r() * 0.2, gain: gain * (0.4 + r() * 0.6), dur: 1.5 }, r),
    })),
    5,
    noiseDb,
  );
  return { sig, times };
}

describe('NoteListener with guitar-like sound in a room', { timeout: 120_000 }, () => {
  it('detects every pluck of a melody whose notes keep ringing, and no extra ones', () => {
    for (const tuning of [0, -25]) {
      for (let seed = 1; seed <= 6; seed++) {
        const { sig, times } = melody(seed * 31 + tuning, tuning);
        const onsets = stream(sig);
        const missed = times.filter((t) => !onsets.some((o) => o > t - 30 && o < t + 120));
        const extra = onsets.filter((o) => !times.some((t) => o > t - 30 && o < t + 120));
        expect(missed, `tuning ${tuning}¢ seed ${seed}: missed plucks`).toEqual([]);
        expect(extra, `tuning ${tuning}¢ seed ${seed}: extra onsets`).toEqual([]);
      }
    }
  });

  it('step mode follows the whole melody on the first try', () => {
    for (const tuning of [0, -25]) {
      for (let seed = 1; seed <= 6; seed++) {
        const { sig } = melody(seed * 31 + tuning, tuning);
        expect(follow(sig, MELODY.map((x) => [x])), `tuning ${tuning}¢ seed ${seed}`).toBe(MELODY.length);
      }
    }
  });

  it('a strum is one pluck, and the chord is heard', () => {
    const chords: Record<string, string[]> = {
      G: ['G2', 'B2', 'D3', 'G3', 'B3', 'G4'],
      C: ['C3', 'E3', 'G3', 'C4', 'E4'],
      D: ['D3', 'A3', 'D4', 'F#4'],
      Em: ['E2', 'B2', 'E3', 'G3', 'B3', 'E4'],
      Am: ['A2', 'E3', 'A3', 'C4', 'E4'],
      E: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'],
      A: ['A2', 'E3', 'A3', 'C#4', 'E4'],
      F: ['F2', 'C3', 'F3', 'A3', 'C4', 'F4'],
    };
    for (const [name, notes] of Object.entries(chords)) {
      for (let seed = 1; seed <= 3; seed++) {
        const r = rng(seed * 97 + name.length);
        const midis = notes.map(m);
        // Rings past the end of the recording: a sudden stop is a different event (a palm mute).
        const strum = new Float32Array(Math.round(1.8 * SR));
        midis.forEach((x, i) => {
          const s = guitarString(x, { cents: (r() * 2 - 1) * 12, pluckPos: 0.12 + r() * 0.2, gain: 0.3 / Math.sqrt(midis.length), dur: 1.8 }, r);
          const off = Math.round(i * 0.014 * SR);
          for (let k = 0; k + off < strum.length; k++) strum[k + off] += s[k];
        });
        const sig = room(1.9, [{ atS: 0.3, sig: strum }]);
        expect(stream(sig), `${name} seed ${seed}`).toHaveLength(1);
        expect(follow(sig, [midis]), `${name} seed ${seed}`).toBe(1);
      }
    }
  });

  it('nothing registers from room noise or the mic starting up', () => {
    for (const noiseDb of [-40, -50, -65]) expect(stream(room(3, [], 5, noiseDb)), `room ${noiseDb} dBFS`).toEqual([]);
  });

  it('a quiet guitar is heard as long as it stands out from the room (unplugged electric, soft acoustic)', () => {
    // Room noise ≈ noiseDb − 2 dBFS; playing levels peak ≈ −14 dBFS + levelDb (−20 ≈ 44% on the
    // meter, which used to miss a third of the notes in a typical room).
    const cases: [noiseDb: number, levelDb: number][] = [
      [-50, 0],
      [-50, -10],
      [-50, -20],
      [-65, -30],
      [-65, -40],
      [-40, -10],
    ];
    for (const [noiseDb, levelDb] of cases) {
      for (let seed = 1; seed <= 3; seed++) {
        const { sig } = melody(seed * 31, 0, levelDb, noiseDb);
        expect(follow(sig, MELODY.map((x) => [x])), `room ${noiseDb} dBFS, playing ${levelDb} dB, seed ${seed}`).toBe(MELODY.length);
      }
    }
  });
});
