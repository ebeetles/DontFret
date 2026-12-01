import { describe, expect, it } from 'vitest';
import { magnitudeSpectrum } from './fft';
import { expectationFor, nameToMidi, NoteListener, type Expectation } from './listener';
import { pluck, strum } from './pluck';
import { STANDARD_TUNING } from '../core/types';

const SR = 48000;

/** Mix events into a timeline, then "record" it like a laptop mic: weak lows plus hiss. */
function recording(totalS: number, events: { atS: number; sig: Float32Array }[], seed = 3): Float32Array {
  const out = new Float32Array(Math.round(totalS * SR));
  for (const e of events) {
    const off = Math.round(e.atS * SR);
    for (let i = 0; i < e.sig.length && i + off < out.length; i++) out[i + off] += e.sig[i];
  }
  // One-pole high-pass at ~150 Hz: a low E's fundamental is mostly gone, as on real laptops.
  const a = Math.exp((-2 * Math.PI * 150) / SR);
  let px = 0;
  let py = 0;
  let s = seed;
  for (let i = 0; i < out.length; i++) {
    const y = a * (py + out[i] - px);
    px = out[i];
    py = y;
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = y + ((s / 4294967296) * 2 - 1) * 0.002; // ≈ −54 dBFS hiss
  }
  return out;
}

function listen(sig: Float32Array): NoteListener {
  const l = new NoteListener(SR);
  for (let i = 0; i < sig.length; i += 512) {
    const chunk = sig.subarray(i, Math.min(sig.length, i + 512));
    l.push(chunk, ((i + chunk.length) / SR) * 1000);
  }
  return l;
}

const exp = (...names: string[]): Expectation => ({ midis: names.map((n) => nameToMidi(n)!), percussive: false });
const heard = (sig: Float32Array, e: Expectation) => listen(sig).take(e, -1) !== null;
/**
 * Plays `sig` into a listener the way step mode does: audio streams in, and after each chunk
 * we ask whether the current beat was played; if so we move on to the next. Returns when each
 * beat was heard.
 */
function follow(sig: Float32Array, beats: Expectation[]): number[] {
  const l = new NoteListener(SR);
  const times: number[] = [];
  let since = -1;
  for (let i = 0; i < sig.length && times.length < beats.length; i += 512) {
    const chunk = sig.subarray(i, Math.min(sig.length, i + 512));
    const now = ((i + chunk.length) / SR) * 1000;
    l.push(chunk, now);
    const t = l.take(beats[times.length], since);
    if (t !== null) {
      times.push(t);
      since = now - 250; // as Practice does: the new beat starts now, with a little grace
    }
  }
  return times;
}

const midisOf = (...names: string[]) => names.map((n) => nameToMidi(n)!);
const chordExp = (...names: string[]): Expectation => ({ midis: midisOf(...names), percussive: false });
const note = (name: string, seed = 1) => recording(1.2, [{ atS: 0.3, sig: pluck(nameToMidi(name)!, SR, 0.9, seed) }]);

describe('pitch helpers', () => {
  it('parses note names and builds expectations from tab', () => {
    expect(nameToMidi('E2')).toBe(40);
    expect(nameToMidi('C#3')).toBe(49);
    expect(nameToMidi('Bb4')).toBe(70);
    const e = expectationFor({ notes: [{ string: 6, fret: 3 }, { string: 5, fret: 2 }, { string: 4, fret: 0 }, { string: 1, fret: null }] }, STANDARD_TUNING);
    expect(e).toEqual({ midis: [43, 47, 50], percussive: false });
    expect(expectationFor({ notes: [{ string: 3, fret: null }] }, STANDARD_TUNING)).toEqual({ midis: [], percussive: true });
  });

  it('magnitude spectrum reads a sine amplitude', () => {
    const n = 8192;
    const ring = new Float32Array(n);
    const f = (200 * SR) / n; // bin-centred
    for (let i = 0; i < n; i++) ring[i] = 0.3 * Math.sin((2 * Math.PI * f * i) / SR);
    const mag = magnitudeSpectrum(ring, n, n);
    expect(mag[200]).toBeCloseTo(0.3, 2);
  });
});

describe('NoteListener: single notes', () => {
  for (const name of ['E2', 'A2', 'D3', 'G3', 'B3', 'E4', 'A4', 'E5', 'C6']) {
    it(`hears ${name}, and not its semitone neighbours`, () => {
      const sig = note(name);
      const m = nameToMidi(name)!;
      expect(heard(sig, { midis: [m], percussive: false })).toBe(true);
      expect(heard(sig, { midis: [m + 1], percussive: false })).toBe(false);
      expect(heard(sig, { midis: [m - 1], percussive: false })).toBe(false);
    });
  }

  it('does not accept the same note an octave too high', () => {
    expect(heard(note('E3'), exp('E2'))).toBe(false);
    expect(heard(note('A3'), exp('A2'))).toBe(false);
  });

  it('hears nothing in silence', () => {
    const l = listen(recording(1.5, []));
    expect(l.onsetTimes).toEqual([]);
    expect(l.take(exp('E2'), -1)).toBeNull();
  });
});

describe('NoteListener: chords', () => {
  const G = ['G2', 'B2', 'D3', 'G3', 'B3', 'G4'];
  const C = ['C3', 'E3', 'G3', 'C4', 'E4'];
  const Em = ['E2', 'B2', 'E3', 'G3', 'B3', 'E4'];
  const D = ['D3', 'A3', 'D4', 'F#4'];
  const chord = (names: string[]) => recording(1.4, [{ atS: 0.3, sig: strum(names.map((n) => nameToMidi(n)!), SR, 1) }]);

  it('hears G, C, Em and D strummed', () => {
    for (const c of [G, C, Em, D]) expect(heard(chord(c), exp(...c))).toBe(true);
  });

  it('does not accept a different chord', () => {
    expect(heard(chord(C), exp(...G))).toBe(false);
    expect(heard(chord(G), exp(...C))).toBe(false);
    expect(heard(chord(Em), exp(...G))).toBe(false);
    expect(heard(chord(D), exp(...G))).toBe(false);
  });

  it('tells major from minor (a note\'s 5th harmonic is a major third, so presence alone is not enough)', () => {
    const E = ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'];
    const A = ['A2', 'E3', 'A3', 'C#4', 'E4'];
    const Am = ['A2', 'E3', 'A3', 'C4', 'E4'];
    expect(heard(chord(Em), exp(...E))).toBe(false);
    expect(heard(chord(E), exp(...Em))).toBe(false);
    expect(heard(chord(Am), exp(...A))).toBe(false);
    expect(heard(chord(E), exp(...E))).toBe(true);
    expect(heard(chord(Am), exp(...Am))).toBe(true);
  });

  it('still hears a strum where one treble string does not ring', () => {
    const sig = recording(1.4, [{ atS: 0.3, sig: strum(['G2', 'B2', 'D3', 'G3', 'B3'].map((n) => nameToMidi(n)!), SR, 1) }]);
    expect(heard(sig, exp(...G))).toBe(true);
  });
});

describe('NoteListener: timing (streamed like step mode)', () => {
  const G = midisOf('G2', 'B2', 'D3', 'G3', 'B3', 'G4');

  it('a note still ringing does not count again; a fresh pluck does', () => {
    const ringing = recording(1.8, [{ atS: 0.2, sig: pluck(nameToMidi('G3')!, SR, 1.6) }]);
    expect(follow(ringing, [exp('G3'), exp('G3')])).toHaveLength(1);
    const twice = recording(1.8, [
      { atS: 0.2, sig: pluck(nameToMidi('G3')!, SR, 0.6, 1) },
      { atS: 0.8, sig: pluck(nameToMidi('G3')!, SR, 0.9, 2) },
    ]);
    expect(follow(twice, [exp('G3'), exp('G3')])).toHaveLength(2);
  });

  it('one strum is one pluck, so a repeated chord needs a second strum', () => {
    const e = { midis: G, percussive: false };
    for (let seed = 1; seed <= 6; seed++) {
      const once = recording(1.8, [{ atS: 0.3, sig: strum(G, SR, 1.5, 12, seed * 101) }]);
      expect(listen(once).onsetTimes).toHaveLength(1);
      expect(follow(once, [e, e])).toHaveLength(1);
    }
    const twice = recording(2, [
      { atS: 0.2, sig: strum(G, SR, 0.7, 12, 3) },
      { atS: 0.9, sig: strum(G, SR, 1.1, 12, 4) },
    ]);
    expect(follow(twice, [e, e])).toHaveLength(2);
  });

  it('only counts plucks after the beat started', () => {
    const l = listen(note('A3'));
    expect(l.take(exp('A3'), 400)).toBeNull(); // the pluck at 300 ms was before this beat
  });

  it('keeps up with quick notes: each pluck satisfies one beat, in order', () => {
    const seq = ['E4', 'F4', 'G4', 'E4'];
    const sig = recording(1.8, seq.map((n, i) => ({ atS: 0.2 + i * 0.25, sig: pluck(nameToMidi(n)!, SR, 0.5, i + 1) })));
    const times = follow(sig, seq.map((n) => exp(n)));
    expect(times).toHaveLength(4);
  });

  it('a wrong note does not advance, then the right one does', () => {
    const sig = recording(1.6, [
      { atS: 0.2, sig: pluck(nameToMidi('F3')!, SR, 0.5, 4) },
      { atS: 0.8, sig: pluck(nameToMidi('G3')!, SR, 0.6, 5) },
    ]);
    const times = follow(sig, [exp('G3')]);
    expect(times).toHaveLength(1);
    expect(times[0]).toBeGreaterThan(700);
  });

  it('an old note still ringing a semitone away does not block the new one', () => {
    // Open E4 left ringing on one string while F4 is played on another.
    const sig = recording(1.8, [
      { atS: 0.2, sig: pluck(nameToMidi('E4')!, SR, 1.6, 6, 0.5) },
      { atS: 0.7, sig: pluck(nameToMidi('F4')!, SR, 1.0, 7, 0.5) },
    ]);
    expect(follow(sig, [exp('E4'), exp('F4')])).toHaveLength(2);
  });

  it('chord changes with the old chord still ringing are heard (Am → A, F → A barre)', () => {
    const pairs: [string[], string[]][] = [
      [['A2', 'E3', 'A3', 'C4', 'E4'], ['A2', 'E3', 'A3', 'C#4', 'E4']],
      [['F2', 'C3', 'F3', 'A3', 'C4', 'F4'], ['A2', 'E3', 'A3', 'C#4', 'E4', 'A4']],
    ];
    for (const [from, to] of pairs) {
      for (let seed = 1; seed <= 6; seed++) {
        const sig = recording(2.2, [
          { atS: 0.2, sig: strum(midisOf(...from), SR, 2, 12, seed * 13) },
          { atS: 1.0, sig: strum(midisOf(...to), SR, 1.2, 12, seed * 17) },
        ]);
        expect(follow(sig, [chordExp(...from), chordExp(...to)]), `${from} → ${to}, seed ${seed}`).toHaveLength(2);
      }
    }
  });

  it('a muted strum counts as a hit for an all-muted beat', () => {
    const thump = recording(1, [{ atS: 0.3, sig: strum([40, 45, 50, 55], SR, 0.08) }]);
    expect(listen(thump).take({ midis: [], percussive: true }, -1)).not.toBeNull();
  });
});
