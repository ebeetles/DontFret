// TabSong → alphaTex (SPEC §4.5), so pasted ASCII tabs render in the same alphaTab player
// as uploaded files. alphaTex numbers strings like guitarists do (1 = high E).
import type { Beat, TabSong } from './types';

const QUARTER = 960;

function durationValue(ticks: number | undefined): number {
  const t = ticks ?? QUARTER;
  // Nearest power-of-two note value: 1 = whole, 4 = quarter, 16 = sixteenth.
  const v = Math.round(Math.log2((QUARTER * 4) / t));
  return 2 ** Math.min(6, Math.max(0, v));
}

function escape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function noteTex(n: { string: number; fret: number | null }): string {
  return n.fret === null ? `x.${n.string}` : `${n.fret}.${n.string}`;
}

function beatTex(b: Beat): string {
  const dur = durationValue(b.durationTicks);
  if (b.notes.length === 0) return `r.${dur}`;
  if (b.notes.length === 1) return `${noteTex(b.notes[0])}.${dur}`;
  return `(${b.notes.map(noteTex).join(' ')}).${dur}`;
}

/** Converts a song to alphaTex, starting a new bar every `beatsPerBar` quarter notes. */
export function toAlphaTex(song: TabSong, beatsPerBar = 4): string {
  const header = [
    `\\title "${escape(song.title)}"`,
    `\\tuning ${song.tuning.map((t) => t.toLowerCase()).join(' ')}`,
    '.',
  ];
  const barTicks = QUARTER * beatsPerBar;
  const parts: string[] = [];
  let ticksInBar = 0;
  for (const b of song.beats) {
    const ticks = (QUARTER * 4) / durationValue(b.durationTicks);
    if (ticksInBar > 0 && ticksInBar + ticks > barTicks) {
      parts.push('|');
      ticksInBar = 0;
    }
    parts.push(beatTex(b));
    ticksInBar += ticks;
  }
  return `${header.join('\n')}\n${parts.join(' ')}\n`;
}
