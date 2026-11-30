import { describe, expect, it } from 'vitest';
import { assignFingering, candidatePositions, fingersFromPositions, greedyPositions, positionCost, summarize, totalCost, type PositionStrategy } from './fingering';
import { buildShapeIndex } from './chordMatch';
import { COMMON_CHORDS } from '../data/commonChords';
import { STANDARD_TUNING, type Beat, type StringNum, type TabSong } from './types';

const index = buildShapeIndex(COMMON_CHORDS);
const n = (string: number, fret: number | null) => ({ string: string as StringNum, fret });
const single = (string: number, fret: number): Beat => ({ notes: [n(string, fret)] });
const song = (beats: Beat[]): TabSong => ({ title: 't', tuning: [...STANDARD_TUNING], beats });

const G: Beat = { notes: [n(1, 3), n(2, 0), n(3, 0), n(4, 0), n(5, 2), n(6, 3)] };
const A_BARRE_5: Beat = { notes: [n(1, 5), n(2, 5), n(3, 6), n(4, 7), n(5, 7), n(6, 5)] };

describe('positionCost', () => {
  it('is zero for staying put at the first fret with notes in reach', () => {
    expect(positionCost(1, 1, single(1, 3))).toBe(0);
  });
  it('charges for shifts, stretches and height', () => {
    expect(positionCost(1, 3, single(1, 3))).toBeGreaterThan(positionCost(3, 3, single(1, 3)));
    expect(positionCost(1, 1, single(1, 7))).toBeGreaterThan(0); // pinky stretch
    expect(positionCost(5, 5, single(1, 3))).toBeGreaterThan(positionCost(5, 5, single(1, 6))); // behind index
  });
  it('candidates keep the notes within four frets', () => {
    expect(candidatePositions({ notes: [n(1, 5), n(2, 7)] })).toEqual([4, 5]);
    expect(candidatePositions({ notes: [n(1, 2), n(2, 8)] })).toEqual([2]);
  });
});

describe('greedyPositions', () => {
  it('keeps the position while notes fit, then shifts minimally', () => {
    const beats = [single(1, 1), single(1, 3), single(1, 4), single(1, 6)];
    const p = greedyPositions(beats, beats.map(() => null));
    expect(p.slice(0, 3)).toEqual([1, 1, 1]);
    expect(p[3]).toBe(3); // 6 needs p ≥ 3; smallest shift
  });

  it('respects anchors', () => {
    const beats = [single(1, 1), single(1, 2), single(1, 3)];
    const p = greedyPositions(beats, [null, 7, null]);
    expect(p[1]).toBe(7);
  });
});

describe('fingersFromPositions', () => {
  it('finger = fret − p + 1', () => {
    const [b] = fingersFromPositions([{ notes: [n(3, 5), n(1, 7)] }], [5]);
    expect(b.notes.map((x) => x.finger)).toEqual([1, 3]);
  });
  it('same fret at p → index barre', () => {
    const [b] = fingersFromPositions([{ notes: [n(1, 5), n(2, 5), n(3, 5)] }], [5]);
    expect(b.barre).toEqual({ fret: 5, fromString: 1, toString: 3, finger: 1 });
  });
  it('same fret above p → adjacent fingers, lower string gets the lower finger', () => {
    const [b] = fingersFromPositions([{ notes: [n(2, 2), n(3, 2), n(4, 2)] }], [1]);
    const byString = Object.fromEntries(b.notes.map((x) => [x.string, x.finger]));
    expect(byString).toEqual({ 4: 2, 3: 3, 2: 4 });
  });
});

describe('assignFingering', () => {
  it('chord beats become anchors; greedy respects them', () => {
    const beats = [single(1, 1), G, single(3, 2), A_BARRE_5, single(1, 5)];
    const out = assignFingering(song(beats), index);
    expect(out.beats[1].fingeringSource).toBe('chord');
    expect(out.beats[1].chordName).toBe('G');
    expect(out.beats[1].position).toBe(2);
    expect(out.beats[3].fingeringSource).toBe('chord');
    expect(out.beats[3].position).toBe(5);
    expect(out.beats[0].fingeringSource).toBe('strategy');

    // A strategy that ignores anchors still can't move them.
    const rebel: PositionStrategy = (b) => b.map(() => 9);
    const forced = assignFingering(song(beats), index, rebel);
    expect(forced.beats[1].position).toBe(2);
    expect(forced.beats[3].position).toBe(5);
  });

  it('explicit file fingering wins over chord matching', () => {
    const fileG: Beat = { notes: G.notes.map((x) => (x.fret ? { ...x, finger: 4 as const } : x)) };
    fileG.notes[4] = { ...fileG.notes[4], finger: 1 };
    const out = assignFingering(song([fileG]), index);
    expect(out.beats[0].fingeringSource).toBe('file');
    expect(out.beats[0].notes[0].finger).toBe(4);
  });

  it('skips chord matching for non-standard tunings', () => {
    const out = assignFingering({ ...song([G]), tuning: ['D4', 'B3', 'G3', 'D3', 'G2', 'D2'] }, index);
    expect(out.beats[0].fingeringSource).toBe('strategy');
  });

  it('totalCost is consistent with positionCost and the summary', () => {
    const beats = [single(1, 1), single(1, 3), single(1, 6), single(1, 8), single(1, 10)];
    const p = greedyPositions(beats, beats.map(() => null));
    let manual = 0;
    for (let t = 0; t < beats.length; t++) manual += positionCost(t ? p[t - 1] : p[0], p[t], beats[t]);
    expect(totalCost(beats, p)).toBeCloseTo(manual, 12);
    const out = assignFingering(song(beats), index);
    expect(summarize(out).totalCost).toBeCloseTo(totalCost(out.beats, out.beats.map((b) => b.position!)), 12);
    expect(summarize(out).handShifts).toBeGreaterThan(0);
  });
});
