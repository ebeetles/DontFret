// Internal note model (SPEC §4.1).
// Guitarist convention: string 1 = high E, string 6 = low E. Fret 0 = open, null = muted.

export type StringNum = 1 | 2 | 3 | 4 | 5 | 6;
export type Finger = 1 | 2 | 3 | 4; // index, middle, ring, pinky (thumb not used)

export type TabNote = { string: StringNum; fret: number | null; finger?: Finger };

export type Barre = { fret: number; fromString: number; toString: number; finger: Finger };

export type FingeringSource = 'file' | 'chord' | 'strategy';

export type Beat = {
  notes: TabNote[];
  durationTicks?: number;
  position?: number; // hand position p (index finger's fret)
  barre?: Barre;
  fingeringSource?: FingeringSource;
  chordName?: string; // e.g. "G", shown in the UI when matched
};

export type TabSong = { title: string; tuning: string[]; beats: Beat[] };

export type Pt = { x: number; y: number };

/** Standard tuning, high E → low E, scientific pitch notation. */
export const STANDARD_TUNING = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];

export function isStandardTuning(tuning: string[]): boolean {
  return (
    tuning.length === 6 &&
    tuning.every((t, i) => t.toUpperCase() === STANDARD_TUNING[i])
  );
}

/** Notes that need a fretting finger (fret ≥ 1). */
export function frettedNotes(beat: Beat): TabNote[] {
  return beat.notes.filter((n) => n.fret !== null && n.fret > 0);
}
