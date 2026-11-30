import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { chordName, convertChordsDb, convertPosition, type ChordsDbChord } from '../src/chordsDb.js';

const require = createRequire(import.meta.url);
const guitar = require('@tombatossals/chords-db/lib/guitar.json') as { chords: Record<string, ChordsDbChord[]> };

describe('chords-db conversion', () => {
  it('reverses string order to high E → low E (open C)', () => {
    const c = convertPosition('C', { frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], baseFret: 1, barres: [] })!;
    expect(c.voicingKey).toBe('01023x');
    expect(c.fingers).toBe('010230');
    expect(c.shapeKey).toBeNull();
  });

  it('applies baseFret and records barres (C barre at 8)', () => {
    const c = convertPosition('C', { frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], baseFret: 8, barres: [1], capo: true })!;
    expect(c.voicingKey).toBe('889aa8');
    expect(c.shapeKey).toBe('001220');
    expect(c.barre).toEqual({ fret: 8, fromString: 1, toString: 6 });
  });

  it('names chords', () => {
    expect(chordName('Fsharp', 'minor')).toBe('F#m');
    expect(chordName('C', 'major')).toBe('C');
    expect(chordName('A', '/E')).toBe('A/E');
    expect(chordName('G', 'maj7')).toBe('Gmaj7');
  });

  it('open G in chords-db has the 3-finger fingering the matcher expects', () => {
    const shapes = convertChordsDb(guitar.chords);
    expect(shapes.length).toBeGreaterThan(1500);
    const g = shapes.find((s) => s.voicingKey === '300023' && s.name === 'G');
    expect(g?.fingers).toBe('300012');
  });
});
