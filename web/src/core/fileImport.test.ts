// The upload path for real files: Guitar Pro bytes → alphaTab's ScoreLoader → TabSong. The .gp
// files are written by alphaTab's exporter (the same way web/scripts/make-samples.ts does), so
// no Guitar Pro licence is needed to test it.
import { describe, expect, it } from 'vitest';
import * as alphaTab from '@coderline/alphatab';
import { parseAsciiTab } from './asciiTab';
import { toAlphaTex } from './alphaTex';
import { NoTabDataError, scoreToTabSong, type SScore } from './scoreAdapter';

const files = import.meta.glob<string>('../../public/songs/*', { query: '?raw', import: 'default', eager: true });
const read = (name: string) => files[`../../public/songs/${name}`];
const index = JSON.parse(read('index.json')) as { title: string; file: string; format: string }[];

function load(bytes: Uint8Array) {
  return scoreToTabSong(alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings()) as unknown as SScore);
}

function gpBytes(tex: string): Uint8Array {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return new alphaTab.exporter.Gp7Exporter().export(importer.readScore(), new alphaTab.Settings());
}

describe('uploading files', () => {
  for (const s of index.filter((x) => x.format === 'ascii')) {
    it(`${s.title} as a Guitar Pro file keeps every note`, () => {
      const ascii = parseAsciiTab(read(s.file), s.title);
      const { song } = load(gpBytes(toAlphaTex(ascii)));
      expect(song.tuning).toEqual(ascii.tuning);
      const notes = (b: { notes: { string: number; fret: number | null }[] }) => b.notes.map((n) => `${n.string}:${n.fret}`).sort();
      expect(song.beats.map(notes)).toEqual(ascii.beats.map(notes));
    });
  }

  it('reads the bundled MusicXML with tab', () => {
    const { song } = load(new TextEncoder().encode(read('twelve-bar-riff.musicxml')));
    expect(song.beats.length).toBeGreaterThan(40);
    expect(song.beats.every((b) => b.notes.every((n) => n.string >= 1 && n.string <= 6))).toBe(true);
  });

  it('refuses MusicXML with pitches but no tab', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
    expect(() => load(new TextEncoder().encode(xml))).toThrow(NoTabDataError);
  });

  it('refuses a file that is not a score', () => {
    expect(() => load(new TextEncoder().encode('This is not really a Guitar Pro file.'))).toThrow();
  });
});
