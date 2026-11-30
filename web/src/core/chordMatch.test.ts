import { describe, expect, it } from 'vitest';
import { buildShapeIndex, matchChord, shapeKeyOf, transposeChordName, voicingKeyOf, keyFromFrets, parseKey } from './chordMatch';
import { COMMON_CHORDS } from '../data/commonChords';
import type { Beat, StringNum } from './types';

const index = buildShapeIndex(COMMON_CHORDS);

/** Beat from a voicing key (high E → low E). */
function beatOf(key: string): Beat {
  const notes = parseKey(key)
    .map((fret, i) => ({ string: (i + 1) as StringNum, fret }))
    .filter((_n, i) => key[i] !== 'x');
  return { notes };
}

describe('chordMatch keys', () => {
  it('builds voicing keys high E → low E', () => {
    expect(voicingKeyOf(beatOf('300023'))).toBe('300023');
    expect(voicingKeyOf({ notes: [{ string: 6, fret: 3 }, { string: 1, fret: 3 }] })).toBe('3xxxx3');
  });
  it('encodes frets ≥ 10 as letters', () => {
    expect(keyFromFrets([10, 12, null, 0, 1, 15])).toBe('acx01f');
  });
  it('shape keys are relative and null when open strings are used', () => {
    expect(shapeKeyOf('112331')).toBe('001220');
    expect(shapeKeyOf('556775')).toBe('001220');
    expect(shapeKeyOf('300023')).toBeNull();
  });
  it('transposes chord names', () => {
    expect(transposeChordName('F', 2)).toBe('G');
    expect(transposeChordName('Bbm', 1)).toBe('Bm');
    expect(transposeChordName('Am/E', 3)).toBe('Cm/G');
  });
});

describe('matchChord', () => {
  it('open G gets the index fingering, not one-finger-per-fret (3-2-3)', () => {
    const m = matchChord(beatOf('300023'), index)!;
    expect(m.tier).toBe('exact');
    expect(m.name).toBe('G');
    // high E fret 3 → ring (3), A fret 2 → index (1), low E fret 3 → middle (2)
    expect(m.fingers).toEqual([3, undefined, undefined, undefined, 1, 2]);
    expect(m.position).toBe(2);
  });

  it('matches an E-shape barre at fret 5 via the movable tier', () => {
    const m = matchChord(beatOf('556775'), index)!;
    expect(m.tier).toBe('movable');
    expect(m.name).toBe('A');
    expect(m.barre).toEqual({ fret: 5, fromString: 1, toString: 6, finger: 1 });
    expect(m.fingers).toEqual([1, 1, 2, 4, 3, 1]);
    expect(m.position).toBe(5);
  });

  it('matches a voicing missing one string via the near tier', () => {
    // Open C with the high E left out.
    const m = matchChord(beatOf('x1023x'), index)!;
    expect(m.tier).toBe('near');
    expect(m.name).toBe('C');
    expect(m.fingers).toEqual([undefined, 1, undefined, 2, 3, undefined]);
  });

  it('only keeps fingers for notes the tab actually plays', () => {
    // G with an extra B-string note at fret 3 (G/D-ish variant): 330023 exists, so use one that does not.
    const m = matchChord(beatOf('310023'), index);
    if (m) {
      expect(m.fingers[1]).toBeUndefined(); // B fret 1 isn't in any G voicing
    }
  });

  it('leaves single notes and unknown shapes to the strategy', () => {
    expect(matchChord(beatOf('xxxx3x'), index)).toBeNull();
    expect(matchChord(beatOf('x9xx2x'), index)).toBeNull();
  });
});
