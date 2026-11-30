import { describe, expect, it } from 'vitest';
import { findBlocks, parseAsciiTab, parseTabLine, TabParseError } from './asciiTab';

// Laid out the way classtab.org files are: header comments, a rhythm line above the
// staff, multi-digit frets, a repeat marker and junk after the last bar line.
const CLASSTAB_STYLE = `
Study in A minor (Op. 60 No. 1 style excerpt) - test fixture
Tabbed for Don't Fret tests. Standard tuning.

    |  .     .     .     |  .     .     .     |
E|-----0-----0-----0--|-----------------|
B|--1-----1-----1-----|--10-------12----|
G|--------------------|-----9-----------|
D|--2-----------------|--x--------10----|
A|--------------------|-----------------|
E|--------------------|-----------------| x2

e |-0h2-p0--3/5--~~--|
B |--------------------|
G |--------------------|
D |--------------------|
A |--------------------|
E |--------------------|
`;

describe('asciiTab', () => {
  it('detects tab lines with and without labels', () => {
    expect(parseTabLine('e|--3--|')?.label).toBe('e');
    expect(parseTabLine('|--3--0--|')?.label).toBeNull();
    expect(parseTabLine('  .     .     .  ')).toBeNull();
    expect(parseTabLine('Tabbed by someone, 1999')).toBeNull();
  });

  it('finds 6-line blocks and ignores rhythm/comment lines', () => {
    expect(findBlocks(CLASSTAB_STYLE)).toHaveLength(2);
  });

  it('parses multi-digit frets, muted strings and chords column-wise', () => {
    const song = parseAsciiTab(CLASSTAB_STYLE, 'Fixture');
    const [b0, b1, b2, b3] = song.beats;
    // Beat 0: B1 + D2 together.
    expect(b0.notes).toEqual([{ string: 2, fret: 1 }, { string: 4, fret: 2 }]);
    expect(b1.notes).toEqual([{ string: 1, fret: 0 }]);
    expect(b2.notes).toEqual([{ string: 2, fret: 1 }]);
    expect(b3.notes).toEqual([{ string: 1, fret: 0 }]);
    // Second bar: "10" over "x" in the same column → one beat with a muted string.
    const tenBeat = song.beats.find((b) => b.notes.some((n) => n.fret === 10 && n.string === 2));
    expect(tenBeat?.notes).toEqual([{ string: 2, fret: 10 }, { string: 4, fret: null }]);
    const twelve = song.beats.find((b) => b.notes.some((n) => n.fret === 12));
    expect(twelve?.notes).toEqual([{ string: 2, fret: 12 }, { string: 4, fret: 10 }]);
    expect(song.tuning).toEqual(['E4', 'B3', 'G3', 'D3', 'A2', 'E2']);
  });

  it('survives technique symbols (h p / ~) without crashing', () => {
    const song = parseAsciiTab(CLASSTAB_STYLE);
    const last = song.beats.slice(-5).map((b) => b.notes[0].fret);
    expect(last).toEqual([0, 2, 0, 3, 5]);
  });

  it('every beat gets an equal duration', () => {
    const song = parseAsciiTab(CLASSTAB_STYLE);
    expect(new Set(song.beats.map((b) => b.durationTicks)).size).toBe(1);
  });

  it('throws a friendly error when there is no tab', () => {
    expect(() => parseAsciiTab('just some lyrics\nand chords: G C D')).toThrow(TabParseError);
  });

  it('splits 12 consecutive tab lines into two blocks', () => {
    const block = ['e|-0-|', 'B|-1-|', 'G|-0-|', 'D|-2-|', 'A|-3-|', 'E|---|'].join('\n');
    expect(findBlocks(`${block}\n${block}`)).toHaveLength(2);
  });
});
