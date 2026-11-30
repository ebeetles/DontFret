// Fingering pipeline (SPEC §4.7). Runs once at load / upload time, never during play.
// Precedence per beat: explicit fingering from the file → chord match → position strategy.
import type { Barre, Beat, Finger, TabNote, TabSong } from './types';
import { frettedNotes, isStandardTuning } from './types';
import { applyMatch, matchChord, positionFromFingers, voicingKeyOf, type ChordMatch, type ShapeIndex } from './chordMatch';

/** Decides a hand position p (index finger's fret) per beat. Anchored beats must keep theirs. */
export type PositionStrategy = (beats: Beat[], anchors: (number | null)[]) => number[];

/** Bump when the pipeline's output changes, so stored songs get recomputed. */
export const FINGERING_VERSION = 1;

const SPAN = 3; // index on p, pinky on p + 3
const SHIFT_BASE = 1; // fixed cost of moving the hand at all
const SHIFT_PER_FRET = 1;
const BEHIND_PENALTY = 3; // per fret a note sits below the index finger
const STRETCH_PENALTY = 2; // per fret a note sits beyond the pinky
const HEIGHT_PENALTY = 0.1; // per fret up the neck (slight preference for low positions)

function frets(beat: Beat): number[] {
  return frettedNotes(beat).map((n) => n.fret!);
}

export function fits(beat: Beat, p: number): boolean {
  return frets(beat).every((f) => f >= p && f <= p + SPAN);
}

/** Cost of playing `beat` at position `cur` right after position `prev`: shift + stretch + height. */
export function positionCost(prev: number, cur: number, beat: Beat): number {
  const d = Math.abs(cur - prev);
  const shift = d === 0 ? 0 : SHIFT_BASE + SHIFT_PER_FRET * d;
  let stretch = 0;
  for (const f of frets(beat)) {
    if (f < cur) stretch += BEHIND_PENALTY * (cur - f);
    else if (f > cur + SPAN) stretch += STRETCH_PENALTY * (f - cur - SPAN);
  }
  const height = HEIGHT_PENALTY * Math.max(0, cur - 1);
  return shift + stretch + height;
}

/** Positions worth considering for a beat (always non-empty). */
export function candidatePositions(beat: Beat): number[] {
  const fs = frets(beat);
  if (fs.length === 0) return [];
  const hi = Math.min(...fs);
  // If the notes span more than the hand, lo = hi: index on the lowest note, pinky stretches.
  const lo = Math.min(Math.max(1, Math.max(...fs) - SPAN), hi);
  const out: number[] = [];
  for (let p = lo; p <= hi; p++) out.push(p);
  return out;
}

export function totalCost(beats: Beat[], positions: number[]): number {
  let sum = 0;
  for (let t = 0; t < beats.length; t++) {
    sum += positionCost(t === 0 ? positions[0] : positions[t - 1], positions[t], beats[t]);
  }
  return sum;
}

function firstPosition(beats: Beat[], anchors: (number | null)[]): number {
  for (let t = 0; t < beats.length; t++) {
    if (anchors[t] !== null && anchors[t] !== undefined) return anchors[t]!;
    const c = candidatePositions(beats[t]);
    if (c.length) return c.reduce((best, p) => (positionCost(p, p, beats[t]) < positionCost(best, best, beats[t]) ? p : best));
  }
  return 1;
}

/** Greedy: respects anchors; keeps p while the notes fit [p, p+3], else takes the cheapest move. */
export const greedyPositions: PositionStrategy = (beats, anchors) => {
  const out: number[] = [];
  let prev = firstPosition(beats, anchors);
  for (let t = 0; t < beats.length; t++) {
    const anchor = anchors[t];
    let p: number;
    if (anchor !== null && anchor !== undefined) {
      p = anchor;
    } else if (frets(beats[t]).length === 0 || fits(beats[t], prev)) {
      p = prev;
    } else {
      const cands = candidatePositions(beats[t]);
      p = cands.reduce((best, c) => (positionCost(prev, c, beats[t]) < positionCost(prev, best, beats[t]) ? c : best));
    }
    out.push(p);
    prev = p;
  }
  return out;
};

/**
 * Fingers for beats the strategy positioned: finger = fret − p + 1, plus same-fret rules:
 * several strings on fret p → index barre; on p+1..p+3 → adjacent fingers in string order
 * (the lower-pitched string gets the lower finger). Beats already fingered by the file or a
 * chord match are returned unchanged (apart from their position).
 */
export function fingersFromPositions(beats: Beat[], positions: number[]): Beat[] {
  return beats.map((beat, t) => {
    const p = positions[t];
    if (beat.fingeringSource === 'file' || beat.fingeringSource === 'chord') {
      return { ...beat, position: beat.position ?? p, notes: fillMissing(beat.notes, beat.position ?? p) };
    }
    const fretted = frettedNotes(beat);
    const byFret = new Map<number, TabNote[]>();
    for (const n of fretted) byFret.set(n.fret!, [...(byFret.get(n.fret!) ?? []), n]);

    const fingerOf = new Map<TabNote, Finger>();
    let barre: Barre | undefined;
    let lastFinger = 0;
    for (const fret of [...byFret.keys()].sort((a, b) => a - b)) {
      // Lower-pitched strings (higher string numbers) first.
      const group = byFret.get(fret)!.sort((a, b) => b.string - a.string);
      const desired = clampFinger(fret - p + 1);
      if (group.length > 1 && desired === 1 && lastFinger === 0) {
        const strings = group.map((n) => n.string);
        barre = { fret, fromString: Math.min(...strings), toString: Math.max(...strings), finger: 1 };
        for (const n of group) fingerOf.set(n, 1);
        lastFinger = 1;
        continue;
      }
      let f = Math.max(desired, lastFinger + 1);
      // Keep the group within the four fingers when possible.
      if (f + group.length - 1 > 4) f = Math.max(lastFinger + 1, 4 - group.length + 1);
      for (const n of group) {
        fingerOf.set(n, clampFinger(f));
        f++;
      }
      lastFinger = Math.min(4, f - 1);
    }
    const notes = beat.notes.map((n) => {
      const finger = fingerOf.get(n);
      return finger ? { ...n, finger } : n;
    });
    return { ...beat, notes, barre, position: p, fingeringSource: fretted.length ? 'strategy' : beat.fingeringSource };
  });
}

function clampFinger(f: number): Finger {
  return Math.min(4, Math.max(1, f)) as Finger;
}

/** Notes a near chord match left without a finger get one from the position. */
function fillMissing(notes: TabNote[], p: number): TabNote[] {
  const used = new Set(notes.map((n) => n.finger).filter(Boolean));
  return notes.map((n) => {
    if (n.finger || n.fret === null || n.fret === 0) return n;
    let f = clampFinger(n.fret - p + 1);
    while (used.has(f) && f < 4) f = clampFinger(f + 1);
    used.add(f);
    return { ...n, finger: f };
  });
}

function hasFileFingering(beat: Beat): boolean {
  const fretted = frettedNotes(beat);
  return fretted.length > 0 && fretted.every((n) => n.finger !== undefined);
}

export type FingeringSummary = {
  beats: number;
  fromFile: number;
  chordsMatched: number;
  strategy: number;
  handShifts: number;
  totalCost: number;
};

export function assignFingering(
  song: TabSong,
  shapes: ShapeIndex,
  strategy: PositionStrategy = greedyPositions,
): TabSong {
  const matchChords = isStandardTuning(song.tuning);
  const cache = new Map<string, ChordMatch | null>();

  const prepared: Beat[] = song.beats.map((beat) => {
    // Start clean, but keep explicit fingers from the file.
    const base: Beat = { notes: beat.notes.map((n) => ({ ...n })), durationTicks: beat.durationTicks };
    if (hasFileFingering(base)) {
      return { ...base, fingeringSource: 'file', position: positionFromFingers(base.notes) };
    }
    for (const n of base.notes) delete n.finger;
    if (matchChords && frettedNotes(base).length >= 2) {
      const key = voicingKeyOf(base);
      if (!cache.has(key)) cache.set(key, matchChord(base, shapes));
      const m = cache.get(key);
      if (m) return applyMatch(base, m);
    }
    return base;
  });

  const anchors = prepared.map((b) => (b.fingeringSource ? (b.position ?? null) : null));
  let positions = strategy(prepared, anchors);
  // Anchors are non-negotiable, whatever the strategy returned.
  positions = positions.map((p, t) => anchors[t] ?? p);
  return { ...song, beats: fingersFromPositions(prepared, positions) };
}

export function summarize(song: TabSong): FingeringSummary {
  const beats = song.beats;
  let handShifts = 0;
  let prev: number | undefined;
  for (const b of beats) {
    if (frets(b).length === 0 || b.position === undefined) continue;
    if (prev !== undefined && b.position !== prev) handShifts++;
    prev = b.position;
  }
  const positions = beats.map((b, i) => b.position ?? beats[i - 1]?.position ?? 1);
  return {
    beats: beats.length,
    fromFile: beats.filter((b) => b.fingeringSource === 'file').length,
    chordsMatched: beats.filter((b) => b.fingeringSource === 'chord').length,
    strategy: beats.filter((b) => b.fingeringSource === 'strategy').length,
    handShifts,
    totalCost: totalCost(beats, positions),
  };
}
