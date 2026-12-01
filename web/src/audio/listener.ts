// Hears whether the player actually played the expected note or chord.
//
// This is verification, not transcription: the tab says which pitches to expect, so for each
// pluck (an onset found by spectral flux) we check whether the spectrum right after it holds
// the expected pitches' harmonics. Requiring a fresh onset means a note still ringing from the
// last beat can't satisfy the next one, and each onset satisfies at most one beat, so playing
// quickly never skips a beat.
import type { Beat } from '../core/types';
import { magnitudeSpectrum } from './fft';

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "E2", "C#3", "Bb4" → MIDI number (C4 = 60). */
export function nameToMidi(name: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!m) return null;
  const pc = NOTE_INDEX[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return pc + (Number(m[3]) + 1) * 12;
}

export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** What a beat should sound like: unique MIDI pitches, or a percussive hit for all-muted beats. */
export type Expectation = { midis: number[]; percussive: boolean };

export function expectationFor(beat: Beat | undefined, tuning: readonly string[]): Expectation | null {
  if (!beat || beat.notes.length === 0) return null;
  const open = tuning.map(nameToMidi);
  const midis = new Set<number>();
  for (const n of beat.notes) {
    const o = open[n.string - 1];
    if (n.fret !== null && o !== null && o !== undefined) midis.add(o + n.fret);
  }
  return { midis: [...midis].sort((a, b) => a - b), percussive: midis.size === 0 };
}

// ---------- spectrum tests ----------

const MAX_HARMONIC_HZ = 5000;
/**
 * Smallest partial worth looking at (−100 dBFS): effectively "not digital silence". Loudness
 * isn't the test; standing out of the neighbourhood is (see noteEvidence), so a quiet guitar
 * is judged like a loud one.
 */
const MIN_PEAK = 1e-5;

function median(a: Float32Array, lo: number, hi: number, skipLo: number, skipHi: number): number {
  const vals: number[] = [];
  for (let i = lo; i <= hi; i++) if (i < skipLo || i > skipHi) vals.push(a[i]);
  if (!vals.length) return 0;
  vals.sort((x, y) => x - y);
  return vals[vals.length >> 1];
}

export type NoteEvidence = { present: boolean; score: number };

/**
 * Is pitch `midi` in this amplitude spectrum? At harmonics 1..8, looks for a spectral peak
 * standing out of its neighbourhood whose interpolated frequency is within ~35 cents of the
 * harmonic (a semitone is under one FFT bin at low E, so "largest bin nearby" isn't enough).
 * Needs 3 harmonics, 2 of them among the first three: that's where pitches really differ (in a
 * strummed chord some peak sits near almost any high harmonic), and it rejects a note an
 * octave up, which only has even harmonics of this one. The fundamental itself isn't required:
 * laptop mics barely pick up a low E's 82 Hz.
 */
export function noteEvidence(mag: Float32Array, sampleRate: number, fftSize: number, midi: number, floor = MIN_PEAK): NoteEvidence {
  const f0 = midiToHz(midi);
  const binHz = sampleRate / fftSize;
  const nyq = mag.length - 2;
  let hits = 0;
  let available = 0;
  let score = 0;
  let lowHits = 0;
  for (let h = 1; h <= 8; h++) {
    const fc = h * f0;
    if (fc > MAX_HARMONIC_HZ || fc / binHz > nyq) break;
    available++;
    const c = fc / binHz;
    const search = Math.max(1.5, c * (Math.pow(2, 60 / 1200) - 1));
    const lo = Math.max(2, Math.floor(c - search));
    const hi = Math.min(nyq, Math.ceil(c + search));
    let k = lo;
    for (let i = lo; i <= hi; i++) if (mag[i] > mag[k]) k = i;
    const peak = mag[k];
    // Must be a real local peak, not the flank of a neighbouring one.
    if (!(peak > floor && peak >= mag[k - 1] && peak >= mag[k + 1])) continue;
    const a = Math.log(mag[k - 1] + 1e-12);
    const b = Math.log(peak + 1e-12);
    const g = Math.log(mag[k + 1] + 1e-12);
    const den = a - 2 * b + g;
    const offset = den < 0 ? (0.5 * (a - g)) / den : 0;
    const cents = 1200 * Math.log2(((k + offset) * binHz) / fc);
    if (Math.abs(cents) > 30 + 2 * h) continue; // real strings run slightly sharp up high
    const band = c * (Math.pow(2, 3 / 12) - 1); // ±3 semitones of context
    const bg = median(mag, Math.max(1, Math.floor(c - band)), Math.min(nyq, Math.ceil(c + band)), k - 2, k + 2);
    const ratio = peak / (bg + 1e-9);
    if (ratio > 4) {
      hits++;
      score += Math.log(ratio) / h;
      if (h <= 3) lowHits++;
    }
  }
  const present = available >= 3 ? lowHits >= 2 && hits >= 3 : hits >= available;
  return { present, score };
}

/** What got louder since `before` (a frame from just before the pluck): the notes just played. */
export function contrastSpectrum(mag: Float32Array, before: Float32Array): Float32Array {
  const out = new Float32Array(mag.length);
  for (let i = 0; i < mag.length; i++) out[i] = Math.max(0, mag[i] - 0.6 * before[i]);
  return out;
}

/**
 * Does the spectrum contain the expected pitches? Single notes must also beat their semitone
 * neighbours (a wrong fret). Chords need most of their pitches (strums rarely ring every
 * string equally) including the bass note, unless nearly all are there: G and Em share three
 * notes, and the bass is what tells them apart.
 *
 * `fresh` (see contrastSpectrum) is used when weighing a note against its neighbours, so a
 * neighbour still ringing from the last beat (an open string, the previous chord) doesn't
 * count against what was just played.
 */
export function spectrumMatches(mag: Float32Array, sampleRate: number, fftSize: number, midis: readonly number[], fresh: Float32Array = mag): boolean {
  if (midis.length === 0) return true;
  const peakOf = (a: Float32Array) => a.reduce((m, v) => (v > m ? v : m), 0);
  const floor = Math.max(MIN_PEAK, peakOf(mag) * 0.01); // ignore anything 40 dB below the loudest partial
  const freshFloor = Math.max(MIN_PEAK, peakOf(fresh) * 0.01);
  const ev = midis.map((m) => noteEvidence(mag, sampleRate, fftSize, m, floor));
  const evFresh = (m: number) => noteEvidence(fresh, sampleRate, fftSize, m, freshFloor);
  if (midis.length === 1) {
    if (!ev[0].present) return false;
    const self = evFresh(midis[0]).score;
    return self > evFresh(midis[0] + 1).score && self > evFresh(midis[0] - 1).score;
  }
  const frac = ev.filter((e) => e.present).length / midis.length;
  const bass = ev[midis.indexOf(Math.min(...midis))].present;
  if (!(frac >= 0.6 && (bass || frac >= 0.85))) return false;
  // A chord tone outshone by a note one fret away that isn't in the chord means a wrong finger,
  // or Em played for E. Presence alone can't tell: a note's 5th harmonic is its major third two
  // octaves up, so in an Em strum the E chord's G♯ looks "present" — but much weaker than the G.
  const pcs = new Set(midis.map((m) => m % 12));
  // A rival that is just a harmonic of a chord tone (F♯4 = 3 × B2 in a G chord) proves nothing.
  const harmonicOfChord = (n: number) =>
    midis.some((e) => [3, 5, 6].some((k) => Math.abs(1200 * Math.log2(midiToHz(n) / (k * midiToHz(e)))) < 30));
  for (let i = 0; i < midis.length; i++) {
    const self = evFresh(midis[i]).score;
    for (const d of [-1, 1]) {
      const n = midis[i] + d;
      if (pcs.has(((n % 12) + 12) % 12) || harmonicOfChord(n)) continue;
      const nb = evFresh(n);
      if (nb.present && nb.score > self * 1.25) return false;
    }
  }
  return true;
}

// ---------- the listener ----------

type Frame = { t: number; mag: Float32Array; checked: Map<string, boolean> };
type Onset = { t: number; used: boolean; rejected: Set<string> };

export type ListenerOptions = { hop: number; pitchSize: number; onsetSize: number };
const DEFAULT_OPTS: ListenerOptions = { hop: 1024, pitchSize: 8192, onsetSize: 2048 };

/** How long after an onset its sound is checked (ms). */
const MATCH_FROM_MS = 80;
const MATCH_UNTIL_MS = 380;
/** Two plucks closer than this are one (a note's attack can flicker for ~150 ms in a room). */
const MIN_ONSET_GAP_MS = 200;
/** The first moments of a stream (mic or filter start-up) look like a burst of sound. */
const WARMUP_MS = 200;
/** A bin only counts toward a pluck above this multiple of its background (~14 dB): strict per bin, so room noise stays silent and the overall threshold can be low. */
const ABOVE_FLOOR = 5;

/**
 * Background tracker: drops quickly to quieter levels, creeps up slowly (~40 s time constant at
 * 47 updates/s), so notes come and go over it but a louder room is learned within a minute.
 */
function trackFloor(floor: number, value: number): number {
  return value < floor ? floor + 0.2 * (value - floor) : floor + 0.0005 * (value - floor);
}

export class NoteListener {
  readonly sampleRate: number;
  private o: ListenerOptions;
  private ring: Float32Array;
  private written = 0;
  private pending = 0;
  private prevLog: Float32Array | null = null;
  private flux: { t: number; v: number; rms: number; quiet: boolean }[] = [];
  private frames: Frame[] = [];
  private onsets: Onset[] = [];
  private lastUsedT = -Infinity;
  /** Re-armed once the flux falls back after an onset, so one strum's staggered strings count once. */
  private armed = true;
  private startT: number | null = null;
  /** Background level per frequency bin (short window) and overall: what the room sounds like. */
  private binFloor: Float32Array | null = null;
  private rmsFloor = 0;
  /** Level of the latest hop, dBFS. */
  level = -Infinity;

  constructor(sampleRate: number, opts: Partial<ListenerOptions> = {}) {
    this.sampleRate = sampleRate;
    this.o = { ...DEFAULT_OPTS, ...opts };
    this.ring = new Float32Array(this.o.pitchSize * 2);
  }

  /** Feed mono samples; `endTimeMs` is when the last sample was captured (performance.now() clock). */
  push(samples: Float32Array, endTimeMs: number): void {
    this.startT ??= endTimeMs - (samples.length / this.sampleRate) * 1000;
    const len = this.ring.length;
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.written % len] = samples[i];
      this.written++;
      this.pending++;
      if (this.pending >= this.o.hop) {
        this.pending = 0;
        const t = endTimeMs - ((samples.length - 1 - i) / this.sampleRate) * 1000;
        this.analyse(t);
      }
    }
  }

  /** Recent onset times (for debugging / UI). */
  get onsetTimes(): number[] {
    return this.onsets.map((o) => o.t);
  }

  /**
   * Was the expected beat played after `sinceMs`? Uses the earliest unused onset that sounds
   * right and marks it used. Returns the onset time, or null (keep waiting).
   */
  take(exp: Expectation, sinceMs: number): number | null {
    const key = exp.midis.join(',');

    const latest = this.frames.length ? this.frames[this.frames.length - 1].t : -Infinity;
    for (const on of this.onsets) {
      if (on.used || on.t <= sinceMs || on.t <= this.lastUsedT || on.rejected.has(key)) continue;
      let ok = exp.percussive;
      if (!ok) {
        // Two frames in a row must agree: right after a pluck the window still holds mostly
        // what came before, and a single frame can look like almost anything.
        let run = 0;
        // The last frame whose window ends before the pluck: what was already ringing.
        const before = [...this.frames].reverse().find((f) => f.t <= on.t)?.mag;
        const fkey = `${key}@${on.t}`;
        for (const f of this.frames) {
          if (f.t < on.t + MATCH_FROM_MS || f.t > on.t + MATCH_UNTIL_MS) continue;
          let m = f.checked.get(fkey);
          if (m === undefined) {
            const fresh = before ? contrastSpectrum(f.mag, before) : f.mag;
            m = spectrumMatches(f.mag, this.sampleRate, this.o.pitchSize, exp.midis, fresh);
            f.checked.set(fkey, m);
          }
          run = m ? run + 1 : 0;
          if (run >= 2) {
            ok = true;
            break;
          }
        }
      }
      if (ok) {
        on.used = true;
        this.lastUsedT = on.t;
        return on.t;
      }
      // Wrong notes: once its whole window has been heard, this onset can't match this beat.
      if (latest > on.t + MATCH_UNTIL_MS) on.rejected.add(key);
    }
    return null;
  }

  private analyse(t: number): void {
    const end = this.written;
    // Level.
    let ss = 0;
    const len = this.ring.length;
    for (let i = end - this.o.hop; i < end; i++) ss += this.ring[((i % len) + len) % len] ** 2;
    const rms = Math.sqrt(ss / this.o.hop);
    this.level = 20 * Math.log10(rms + 1e-12);
    const rmsFloorBefore = this.rmsFloor || rms;
    this.rmsFloor = trackFloor(rmsFloorBefore, rms);

    // Onsets: positive spectral flux on a short window. Each bin counts by how far it stands
    // above its own background, in log terms, so a soft pluck in a quiet room (an unplugged
    // electric, a nylon-string guitar, a laptop across the room) registers like a loud one,
    // while room noise sitting at its background contributes nothing.
    const short = magnitudeSpectrum(this.ring, end, this.o.onsetSize);
    const binHz = this.sampleRate / this.o.onsetSize;
    const lo = Math.floor(70 / binHz);
    const hi = Math.min(short.length - 1, Math.ceil(6000 / binHz));
    this.binFloor ??= Float32Array.from(short);
    const floor = this.binFloor;
    const log = new Float32Array(short.length);
    for (let i = lo; i <= hi; i++) {
      log[i] = Math.log(Math.max(1, short[i] / (ABOVE_FLOOR * Math.max(floor[i], 1e-7))));
      floor[i] = trackFloor(floor[i], short[i]);
    }
    let v = 0;
    if (this.prevLog) for (let i = lo; i <= hi; i++) v += Math.max(0, log[i] - this.prevLog[i]);
    v /= hi - lo + 1;
    this.prevLog = log;
    this.flux.push({ t, v, rms, quiet: rms < rmsFloorBefore * 1.26 });
    if (this.flux.length > 48) this.flux.shift();
    this.pickOnset();

    // Pitch frames (long window for semitone resolution down to low E).
    if (this.written >= this.o.pitchSize / 2) {
      this.frames.push({ t, mag: magnitudeSpectrum(this.ring, end, this.o.pitchSize), checked: new Map() });
      while (this.frames.length && this.frames[0].t < t - 1500) this.frames.shift();
    }
    while (this.onsets.length && this.onsets[0].t < t - 4000) this.onsets.shift();
  }

  /** Peak-picks the previous hop's flux against an adaptive threshold (one hop of lookahead). */
  private pickOnset(): void {
    const n = this.flux.length;
    if (n < 3) return;
    const cur = this.flux[n - 2];
    const before = this.flux[n - 3].v;
    const after = this.flux[n - 1].v;
    const hist = this.flux.slice(0, n - 2).map((f) => f.v).sort((a, b) => a - b);
    const med = hist.length ? hist[hist.length >> 1] : 0;
    const threshold = Math.max(0.02, med * 2.5 + 0.01);
    if (!this.armed) {
      if (cur.v < threshold * 0.4) this.armed = true;
      return;
    }
    if (!(cur.v > before && cur.v >= after)) return;
    // No "loudness must go up" test: a softer note played over strings still ringing barely
    // changes the total level, yet its burst of new partials is plain in the flux.
    if (cur.t - (this.startT ?? 0) < WARMUP_MS) return;
    // Some sound over the room (~2 dB; the per-bin test above does the real work), not silence.
    if (cur.v < threshold || cur.quiet || cur.rms < 1e-5) return;
    const last = this.onsets[this.onsets.length - 1];
    if (last && cur.t - last.t < MIN_ONSET_GAP_MS) return;
    this.onsets.push({ t: cur.t, used: false, rejected: new Set() });
    this.armed = false;
  }
}
