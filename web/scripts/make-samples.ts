// Writes upload test files to samples/ (no Guitar Pro licence needed): each bundled song as a
// Guitar Pro 7 file (.gp, via alphaTab's own exporter) and as MusicXML, plus files that should
// be rejected with a helpful message. Run: npm run samples -w web
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as alphaTab from '@coderline/alphatab';
import { parseAsciiTab } from '../src/core/asciiTab';
import { toAlphaTex } from '../src/core/alphaTex';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const songs = join(root, 'web', 'public', 'songs');
const out = join(root, 'samples');
mkdirSync(out, { recursive: true });

function scoreFromTex(tex: string): alphaTab.model.Score {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  return importer.readScore();
}

const index = JSON.parse(readFileSync(join(songs, 'index.json'), 'utf8')) as { slug: string; title: string; file: string; format: string }[];
for (const s of index) {
  if (s.format !== 'ascii') {
    writeFileSync(join(out, s.file), readFileSync(join(songs, s.file)));
    continue;
  }
  const song = parseAsciiTab(readFileSync(join(songs, s.file), 'utf8'), s.title);
  const score = scoreFromTex(toAlphaTex(song));
  score.title = s.title;
  writeFileSync(join(out, `${s.slug}.gp`), new alphaTab.exporter.Gp7Exporter().export(score, new alphaTab.Settings()));
}

// Should be refused: notes but no string/fret data (a piano-style part).
writeFileSync(
  join(out, 'reject-no-tab.musicxml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1"><work><work-title>Pitches only, no tab</work-title></work>
<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${['C', 'D', 'E', 'F'].map((p) => `<note><pitch><step>${p}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`).join('')}
</measure></part></score-partwise>
`,
);
// Should be refused: right extension, not a Guitar Pro file.
writeFileSync(join(out, 'reject-corrupt.gp5'), 'This is not really a Guitar Pro file.\n');

console.log(`Wrote sample files to ${out}`);
