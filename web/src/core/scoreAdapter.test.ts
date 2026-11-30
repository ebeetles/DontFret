import { describe, expect, it } from 'vitest';
import * as alphaTab from '@coderline/alphatab';
import { scoreToTabSong, NoTabDataError, midiToName, listGuitarTracks, type SScore } from './scoreAdapter';
import { toAlphaTex } from './alphaTex';
import { parseAsciiTab } from './asciiTab';

function texScore(tex: string): SScore {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return importer.readScore() as unknown as SScore;
}

describe('scoreAdapter (real alphaTab importer)', () => {
  it('converts alphaTab string numbers (1 = low E) to guitarist numbers (1 = high E)', () => {
    // alphaTex itself uses guitarist numbering: 3.6 = fret 3 on the low E string.
    const { song } = scoreToTabSong(texScore('\\tuning e4 b3 g3 d3 a2 e2 . 3.6.4 0.1.4'));
    expect(song.beats[0].notes).toEqual([{ string: 6, fret: 3 }]);
    expect(song.beats[1].notes).toEqual([{ string: 1, fret: 0 }]);
    expect(song.tuning).toEqual(['E4', 'B3', 'G3', 'D3', 'A2', 'E2']);
  });

  it('skips rests, maps tie continuations to the previous beat, keeps muted notes', () => {
    const adapted = scoreToTabSong(texScore('. 3.6.4 -.6.4 r.4 x.5.4'));
    const { song, beatIdToIndex, indexToBeat } = adapted;
    expect(song.beats.map((b) => b.notes)).toEqual([[{ string: 6, fret: 3 }], [{ string: 5, fret: null }]]);
    const ids = [...beatIdToIndex.entries()];
    expect(ids.map(([, i]) => i)).toEqual([0, 0, 0, 1]);
    expect(indexToBeat).toHaveLength(2);
  });

  it('reads left-hand fingering from the file (alphaTex lf 3 = middle)', () => {
    const { song } = scoreToTabSong(texScore('. 3.6{lf 3}.4'));
    expect(song.beats[0].notes[0].finger).toBe(2);
  });

  it('rejects tracks without tab data', () => {
    expect(() => scoreToTabSong({ title: '', tracks: [] })).toThrow(NoTabDataError);
  });

  it('lists guitar tracks', () => {
    expect(listGuitarTracks(texScore('. 0.1.4'))).toHaveLength(1);
  });

  it('names MIDI pitches', () => {
    expect(midiToName(64)).toBe('E4');
    expect(midiToName(40)).toBe('E2');
  });
});

describe('alphaTex round trip', () => {
  it('ASCII → TabSong → alphaTex → alphaTab → TabSong is lossless for notes', () => {
    const ascii = [
      'e|---0-----3--|-----x--12-|',
      'B|-1----0-----|--3--------|',
      'G|-0-------0--|--2--------|',
      'D|-2----------|--0--------|',
      'A|-3----------|-----------|',
      'E|------------|-----------|',
    ].join('\n');
    const song = parseAsciiTab(ascii, 'Round "trip"');
    const tex = toAlphaTex(song);
    const back = scoreToTabSong(texScore(tex)).song;
    expect(back.title).toBe('Round "trip"');
    expect(back.beats.map((b) => b.notes)).toEqual(song.beats.map((b) => b.notes));
  });
});
