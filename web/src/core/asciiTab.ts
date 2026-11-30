// ASCII tab parser (SPEC §4.4). Finds 6-line string blocks and scans them column by column.
// ASCII tab carries no rhythm, so every beat gets the same duration.
import type { Beat, StringNum, TabNote, TabSong } from './types';
import { STANDARD_TUNING } from './types';

export class TabParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TabParseError';
  }
}

export const ASCII_BEAT_TICKS = 960; // a quarter note in alphaTab ticks

const LABEL_RE = /^\s*([A-Ga-g][#b]?)?\s*(?=[|:\-0-9xX])/;
// Characters that may appear in the body of a tab line.
const TAB_CHARS = /[-0-9xX|:hHpPbBrR/\\~()<>^.*=sStT+ ]/;

type Line = { body: string; label: string | null };

/** Splits a raw line into its string label (if any) and its tab body, or null if it isn't a tab line. */
export function parseTabLine(raw: string): Line | null {
  const line = raw.replace(/\s+$/, '');
  const m = LABEL_RE.exec(line);
  if (!m) return null;
  const label = m[1] ?? null;
  let body = line.slice(m[0].length);
  // Drop the opening bar line so bodies of differently-labeled strings stay aligned.
  if (body.startsWith('||')) body = body.slice(2);
  else if (body.startsWith('|:')) body = body.slice(2);
  else if (body.startsWith('|')) body = body.slice(1);
  // Trailing annotations after the last bar line ("x3", "(repeat)") are not tab.
  const lastBar = body.lastIndexOf('|');
  if (lastBar >= 0 && /[a-wyzA-WYZ]{2,}|x\d/.test(body.slice(lastBar + 1))) body = body.slice(0, lastBar + 1);

  if (body.length < 4) return null;
  let tabChars = 0;
  let dashes = 0;
  for (const ch of body) {
    if (TAB_CHARS.test(ch)) tabChars++;
    if (ch === '-') dashes++;
  }
  if (tabChars / body.length < 0.9) return null;
  if (dashes < 2 || dashes / body.length < 0.3) return null;
  return { body, label };
}

/** Groups consecutive tab lines into 6-string blocks (top line = string 1, high E). */
export function findBlocks(text: string): Line[][] {
  const blocks: Line[][] = [];
  let run: Line[] = [];
  const flush = () => {
    for (let i = 0; i + 6 <= run.length; i += 6) blocks.push(run.slice(i, i + 6));
    run = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const parsed = parseTabLine(raw);
    if (parsed) run.push(parsed);
    else flush();
  }
  flush();
  return blocks;
}

type NoteStart = { col: number; len: number; note: TabNote };

function scanString(body: string, string: StringNum): NoteStart[] {
  const out: NoteStart[] = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch >= '0' && ch <= '9') {
      let j = i;
      while (j < body.length && body[j] >= '0' && body[j] <= '9') j++;
      const digits = body.slice(i, j);
      const n = Number(digits);
      if (n <= 24) {
        out.push({ col: i, len: j - i, note: { string, fret: n } });
      } else {
        // Implausible fret (e.g. "35" written without a dash): read digit by digit.
        for (let k = 0; k < digits.length; k++) {
          out.push({ col: i + k, len: 1, note: { string, fret: Number(digits[k]) } });
        }
      }
      i = j;
    } else if (ch === 'x' || ch === 'X') {
      out.push({ col: i, len: 1, note: { string, fret: null } });
      i++;
    } else {
      i++;
    }
  }
  return out;
}

/** Column-aligned scan of one block → beats. A note that starts inside a multi-digit
 *  number on another string (e.g. "10" over "-3") joins that number's beat. */
export function blockToBeats(block: Line[]): Beat[] {
  const starts: NoteStart[] = [];
  block.forEach((line, i) => starts.push(...scanString(line.body, (i + 1) as StringNum)));
  starts.sort((a, b) => a.col - b.col || a.note.string - b.note.string);

  const beats: Beat[] = [];
  let current: { end: number; notes: Map<number, TabNote> } | null = null;
  for (const s of starts) {
    if (current && s.col <= current.end && !current.notes.has(s.note.string)) {
      current.notes.set(s.note.string, s.note);
      current.end = Math.max(current.end, s.col + s.len - 1);
      continue;
    }
    if (current) beats.push(toBeat(current.notes));
    current = { end: s.col + s.len - 1, notes: new Map([[s.note.string, s.note]]) };
  }
  if (current) beats.push(toBeat(current.notes));
  return beats;
}

function toBeat(notes: Map<number, TabNote>): Beat {
  return {
    notes: [...notes.values()].sort((a, b) => a.string - b.string),
    durationTicks: ASCII_BEAT_TICKS,
  };
}

/** Uses the block's string labels (if all present) to derive a tuning, high → low. */
function tuningFromLabels(block: Line[]): string[] {
  const labels = block.map((l) => l.label);
  if (labels.some((l) => !l)) return [...STANDARD_TUNING];
  const std = STANDARD_TUNING.map((t) => t.slice(0, -1).toUpperCase());
  const same = labels.every((l, i) => l!.toUpperCase() === std[i]);
  if (same) return [...STANDARD_TUNING];
  // Non-standard tuning: keep the note names with plausible octaves from standard.
  return labels.map((l, i) => `${l!.charAt(0).toUpperCase()}${l!.slice(1)}${STANDARD_TUNING[i].slice(-1)}`);
}

export function parseAsciiTab(text: string, title = 'Pasted tab'): TabSong {
  const blocks = findBlocks(text);
  if (blocks.length === 0) {
    throw new TabParseError(
      "Couldn't find any 6-line tab blocks. Each string should be on its own line, like e|--0--3--|.",
    );
  }
  const beats = blocks.flatMap(blockToBeats);
  if (beats.length === 0) throw new TabParseError('Found tab lines, but no notes in them.');
  return { title, tuning: tuningFromLabels(blocks[0]), beats };
}
