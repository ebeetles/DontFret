// Bundled fallback chord index (~30 common open + barre shapes), used when the backend's
// chord_shapes table is unavailable. Keys are high E → low E; see core/chordMatch.ts.
import type { ChordShape } from '../core/chordMatch';
import { shapeKeyOf } from '../core/chordMatch';

type Row = [name: string, voicing: string, fingers: string, barre?: [fret: number, from: number, to: number]];

const ROWS: Row[] = [
  // Open chords
  ['C', '01023x', '010230'],
  ['G', '300023', '300012'],
  ['G', '330023', '430012'],
  ['D', '2320xx', '231000'],
  ['A', '02220x', '032100'],
  ['E', '001220', '001320'],
  ['Am', '01220x', '013200'],
  ['Em', '000220', '000320'],
  ['Dm', '1320xx', '132000'],
  ['Fmaj7', '0123xx', '012300'],
  ['C7', '01323x', '014230'],
  ['G7', '100023', '100023'],
  ['D7', '2120xx', '312000'],
  ['A7', '02020x', '030200'],
  ['E7', '001020', '001020'],
  ['B7', '20212x', '403120'],
  ['Am7', '01020x', '010200'],
  ['Cadd9', '33023x', '430120'],
  ['Dsus4', '3320xx', '431000'],
  ['Dsus2', '0320xx', '031000'],
  ['Asus2', '00220x', '002100'],
  ['Asus4', '03220x', '032100'],
  // Barre chords (movable)
  ['F', '112331', '112431', [1, 1, 6]],
  ['Fm', '111331', '111431', [1, 1, 6]],
  ['F7', '112131', '112131', [1, 1, 6]],
  ['Fm7', '111131', '111131', [1, 1, 6]],
  ['Bm', '23442x', '124310', [2, 1, 5]],
  ['Bb', '13331x', '143210', [1, 1, 5]],
  ['Bbm', '12331x', '124310', [1, 1, 5]],
  ['Bb7', '13131x', '141310', [1, 1, 5]],
  // Power chords (movable)
  ['F5', 'xxx331', '000431'],
  ['Bb5', 'xx331x', '004310'],
];

export const COMMON_CHORDS: ChordShape[] = ROWS.map(([name, voicingKey, fingers, barre]) => ({
  name,
  voicingKey,
  fingers,
  shapeKey: shapeKeyOf(voicingKey),
  barre: barre ? { fret: barre[0], fromString: barre[1], toString: barre[2] } : null,
  source: 'bundled',
}));
