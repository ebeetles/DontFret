// chords-db (MIT) guitar positions → chord_shapes rows.
//
// String order: chords-db lists frets/fingers LOW E → HIGH E, relative to baseFret
// (fret f > 0 is absolute fret f + baseFret − 1; 0 = open; −1 = muted). Our keys are
// HIGH E → LOW E with absolute frets, so everything is reversed here and only here.
import type { ChordShape } from './types.js';

export type ChordsDbPosition = {
  frets: number[];
  fingers: number[];
  baseFret: number;
  barres: number[];
  capo?: boolean;
};

export type ChordsDbChord = { key: string; suffix: string; positions: ChordsDbPosition[] };

function fretChar(n: number): string {
  return n < 10 ? String(n) : String.fromCharCode(97 + n - 10);
}

export function chordName(key: string, suffix: string): string {
  const root = key.replace('sharp', '#');
  if (suffix === 'major') return root;
  if (suffix === 'minor') return `${root}m`;
  if (suffix.startsWith('/')) return `${root}${suffix}`;
  if (suffix.startsWith('m/')) return `${root}${suffix}`;
  return `${root}${suffix}`;
}

/** Converts one position, or returns null if it can't be expressed (e.g. thumb fingering). */
export function convertPosition(name: string, p: ChordsDbPosition): ChordShape | null {
  if (p.frets.length !== 6 || p.fingers.length !== 6) return null;
  const abs = p.frets.map((f) => (f < 0 ? null : f === 0 ? 0 : f + p.baseFret - 1));
  // index 0 here = high E (string 1)
  const hiToLo = [...abs].reverse();
  const fingersHiToLo = [...p.fingers].reverse();
  if (fingersHiToLo.some((f) => !Number.isInteger(f) || f < 0 || f > 4)) return null;
  // Every fretted string needs a finger.
  if (hiToLo.some((f, i) => f !== null && f > 0 && fingersHiToLo[i] === 0)) return null;

  const voicingKey = hiToLo.map((f) => (f === null ? 'x' : fretChar(f))).join('');
  const played = hiToLo.filter((f): f is number => f !== null);
  const movable = played.length > 0 && played.every((f) => f > 0);
  const min = movable ? Math.min(...played) : 0;
  const shapeKey = movable ? hiToLo.map((f) => (f === null ? 'x' : fretChar(f - min))).join('') : null;

  let barre: ChordShape['barre'] = null;
  if (p.barres.length > 0) {
    const rel = p.barres[0];
    const fret = rel + p.baseFret - 1;
    const strings = hiToLo
      .map((f, i) => ({ f, finger: fingersHiToLo[i], s: i + 1 }))
      .filter((x) => x.f === fret && x.finger > 0);
    if (strings.length >= 2) {
      // The barre finger is the one used most at that fret (normally the index).
      const counts = new Map<number, number>();
      strings.forEach((x) => counts.set(x.finger, (counts.get(x.finger) ?? 0) + 1));
      const finger = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const covered = strings.filter((x) => x.finger === finger).map((x) => x.s);
      barre = { fret, fromString: Math.min(...covered), toString: Math.max(...covered) };
    }
  }

  return {
    voicingKey,
    shapeKey,
    name,
    fingers: fingersHiToLo.join(''),
    barre,
    source: 'chords-db',
  };
}

export function convertChordsDb(chords: Record<string, ChordsDbChord[]>): ChordShape[] {
  const out: ChordShape[] = [];
  const seen = new Set<string>();
  for (const list of Object.values(chords)) {
    for (const chord of list) {
      const name = chordName(chord.key, chord.suffix);
      for (const pos of chord.positions) {
        const shape = convertPosition(name, pos);
        if (!shape) continue;
        const k = `${shape.voicingKey}|${shape.fingers}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(shape);
      }
    }
  }
  return out;
}
