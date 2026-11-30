// Chord-shape matching (SPEC §4.6). Beats with 2+ fretted notes are looked up in a shape index
// (seeded from chords-db) so chords get real fingerings instead of one-finger-per-fret.
//
// Keys are 6 characters, high E → low E. 'x' = unplayed. Frets 0–9 are digits, 10+ are
// letters (a = 10, b = 11, …) so every fret fits in one character.
import type { Barre, Beat, Finger, TabNote } from './types';
import { frettedNotes } from './types';

export type ChordShape = {
  voicingKey: string;
  /** Relative pattern for movable shapes (lowest fretted fret → 0); null if it uses open strings. */
  shapeKey: string | null;
  name: string;
  /** Finger per string, high E → low E; '0' = no finger. */
  fingers: string;
  barre?: { fret: number; fromString: number; toString: number } | null;
  source?: string;
};

export type ShapeIndex = {
  all: ChordShape[];
  byVoicing: Map<string, ChordShape[]>;
  byShape: Map<string, ChordShape[]>;
};

export type MatchTier = 'exact' | 'movable' | 'near';

export type ChordMatch = {
  tier: MatchTier;
  shape: ChordShape;
  name: string;
  /** Finger per TabSong string (index 0 = string 1); undefined = no finger. */
  fingers: (Finger | undefined)[];
  barre?: Barre;
  position: number;
  score: number;
};

export function fretChar(n: number): string {
  return n < 10 ? String(n) : String.fromCharCode(97 + n - 10);
}

export function charFret(c: string): number | null {
  if (c === 'x' || c === 'X') return null;
  if (c >= '0' && c <= '9') return Number(c);
  return c.toLowerCase().charCodeAt(0) - 97 + 10;
}

export function parseKey(key: string): (number | null)[] {
  return [...key].map(charFret);
}

export function keyFromFrets(frets: (number | null)[]): string {
  return frets.map((f) => (f === null ? 'x' : fretChar(f))).join('');
}

/** Voicing key of a beat: played frets per string, 'x' for strings not played or muted. */
export function voicingKeyOf(beat: Beat): string {
  const frets: (number | null)[] = [null, null, null, null, null, null];
  for (const n of beat.notes) frets[n.string - 1] = n.fret;
  return keyFromFrets(frets);
}

/** Shape key: subtract the lowest fretted fret. Open strings make a shape non-movable (null). */
export function shapeKeyOf(voicingKey: string): string | null {
  const frets = parseKey(voicingKey);
  const played = frets.filter((f): f is number => f !== null);
  if (played.length === 0 || played.some((f) => f === 0)) return null;
  const min = Math.min(...played);
  return keyFromFrets(frets.map((f) => (f === null ? null : f - min)));
}

export function buildShapeIndex(shapes: ChordShape[]): ShapeIndex {
  const byVoicing = new Map<string, ChordShape[]>();
  const byShape = new Map<string, ChordShape[]>();
  for (const s of shapes) {
    if (s.voicingKey.length !== 6 || s.fingers.length !== 6) continue;
    const v = byVoicing.get(s.voicingKey) ?? [];
    v.push(s);
    byVoicing.set(s.voicingKey, v);
    const sk = s.shapeKey ?? shapeKeyOf(s.voicingKey);
    if (sk) {
      const list = byShape.get(sk) ?? [];
      list.push(s);
      byShape.set(sk, list);
    }
  }
  return { all: shapes, byVoicing, byShape };
}

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS: Record<string, string> = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B', Fb: 'E' };

function transposeNote(note: string, semis: number): string {
  const sharp = FLATS[note] ?? note;
  const i = SHARPS.indexOf(sharp);
  if (i < 0) return note;
  return SHARPS[(((i + semis) % 12) + 12) % 12];
}

/** Transposes a chord name's root (and slash bass), e.g. ("F", 2) → "G", ("Am/E", 3) → "Cm/G". */
export function transposeChordName(name: string, semis: number): string {
  if (semis === 0) return name;
  const m = /^([A-G][#b]?)(.*?)(?:\/([A-G][#b]?))?$/.exec(name);
  if (!m) return name;
  const [, root, rest, bass] = m;
  return transposeNote(root, semis) + rest + (bass ? `/${transposeNote(bass, semis)}` : '');
}

function shapeFingers(shape: ChordShape): (Finger | undefined)[] {
  return [...shape.fingers].map((c) => {
    const f = Number(c);
    return f >= 1 && f <= 4 ? (f as Finger) : undefined;
  });
}

/** Position = the index finger's fret, or the best guess from the other fingers. */
export function positionFromFingers(notes: TabNote[], barre?: Barre): number {
  if (barre && barre.finger === 1) return barre.fret;
  const fretted = notes.filter((n) => n.fret !== null && n.fret > 0 && n.finger);
  const index = fretted.find((n) => n.finger === 1);
  if (index) return index.fret!;
  if (fretted.length === 0) {
    const frets = frettedNotes({ notes }).map((n) => n.fret!);
    return frets.length ? Math.min(...frets) : 1;
  }
  return Math.max(1, Math.min(...fretted.map((n) => n.fret! - n.finger! + 1)));
}

function buildMatch(
  beat: Beat,
  shape: ChordShape,
  shift: number,
  tier: MatchTier,
  score: number,
): ChordMatch {
  const shapeFrets = parseKey(shape.voicingKey).map((f) => (f === null || f === 0 ? f : f + shift));
  const sf = shapeFingers(shape);
  const fingers: (Finger | undefined)[] = [undefined, undefined, undefined, undefined, undefined, undefined];
  for (const n of beat.notes) {
    const i = n.string - 1;
    // Only keep fingers for notes the beat actually plays at the shape's fret.
    if (n.fret !== null && n.fret > 0 && shapeFrets[i] === n.fret) fingers[i] = sf[i];
  }
  let barre: Barre | undefined;
  if (shape.barre) {
    const fret = shape.barre.fret + shift;
    const from = Math.min(shape.barre.fromString, shape.barre.toString);
    const to = Math.max(shape.barre.fromString, shape.barre.toString);
    let finger: Finger | undefined;
    for (let s = from; s <= to; s++) if (shapeFrets[s - 1] === fret && sf[s - 1]) finger = sf[s - 1];
    if (finger) barre = { fret, fromString: from, toString: to, finger };
  }
  const fingeredNotes = beat.notes.map((n) => ({ ...n, finger: fingers[n.string - 1] }));
  return {
    tier,
    shape,
    name: transposeChordName(shape.name, shift),
    fingers,
    barre,
    position: positionFromFingers(fingeredNotes, barre),
    score,
  };
}

const NEAR_THRESHOLD = 0.7;

function nearMatch(beat: Beat, index: ShapeIndex): ChordMatch | null {
  const beatFrets = parseKey(voicingKeyOf(beat));
  const n = beatFrets.filter((f) => f !== null).length;
  if (n < 3) return null;

  let best: { shape: ChordShape; shift: number; score: number; mismatch: number } | null = null;
  for (const shape of index.all) {
    const base = parseKey(shape.voicingKey);
    const movable = (shape.shapeKey ?? shapeKeyOf(shape.voicingKey)) !== null;
    // Candidate shifts: 0 for the exact voicing, plus alignments on shared strings for movable shapes.
    const shifts = new Set<number>([0]);
    if (movable) {
      for (let i = 0; i < 6; i++) {
        const bf = beatFrets[i];
        const sf = base[i];
        if (bf !== null && bf > 0 && sf !== null && sf > 0) shifts.add(bf - sf);
      }
    }
    for (const shift of shifts) {
      const frets = base.map((f) => (f === null || f === 0 ? f : f + shift));
      if (frets.some((f) => f !== null && f < 0)) continue;
      let overlap = 0;
      let mismatch = 0;
      let shapePlayed = 0;
      for (let i = 0; i < 6; i++) {
        if (frets[i] !== null) shapePlayed++;
        if (beatFrets[i] === null) continue;
        if (frets[i] === beatFrets[i]) overlap++;
        else mismatch++;
      }
      if (overlap < n - 1 || mismatch > 1) continue;
      const score = overlap / Math.max(n, shapePlayed);
      if (score < NEAR_THRESHOLD) continue;
      if (!best || score > best.score || (score === best.score && mismatch < best.mismatch)) {
        best = { shape, shift, score, mismatch };
      }
    }
  }
  return best ? buildMatch(beat, best.shape, best.shift, 'near', best.score) : null;
}

/** Tiered lookup: exact voicing → movable shape → near match. Null = leave it to the strategy. */
export function matchChord(beat: Beat, index: ShapeIndex): ChordMatch | null {
  if (frettedNotes(beat).length < 2) return null;
  const vk = voicingKeyOf(beat);

  const exact = index.byVoicing.get(vk);
  if (exact?.length) return buildMatch(beat, exact[0], 0, 'exact', 1);

  const sk = shapeKeyOf(vk);
  if (sk) {
    const movable = index.byShape.get(sk);
    if (movable?.length) {
      const shape = movable[0];
      const beatMin = Math.min(...parseKey(vk).filter((f): f is number => f !== null));
      const shapeMin = Math.min(...parseKey(shape.voicingKey).filter((f): f is number => f !== null && f > 0));
      return buildMatch(beat, shape, beatMin - shapeMin, 'movable', 1);
    }
  }

  return nearMatch(beat, index);
}

/** Applies a match to a beat (SPEC §4.6 output). */
export function applyMatch(beat: Beat, m: ChordMatch): Beat {
  return {
    ...beat,
    notes: beat.notes.map((n) => {
      const finger = m.fingers[n.string - 1];
      const { finger: _drop, ...rest } = n;
      void _drop;
      return finger ? { ...rest, finger } : rest;
    }),
    barre: m.barre,
    position: m.position,
    chordName: m.name,
    fingeringSource: 'chord',
  };
}
