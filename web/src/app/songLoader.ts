// Load-time pipeline (SPEC §3): tab input → parser → TabSong → fingering → fingered TabSong.
// Runs once per song; play mode only reads the result.
import * as alphaTab from '@coderline/alphatab';
import { parseAsciiTab } from '../core/asciiTab';
import { toAlphaTex } from '../core/alphaTex';
import { applyChordNames, listGuitarTracks, scoreToTabSong, type AdaptedScore, type SScore } from '../core/scoreAdapter';
import { assignFingering, FINGERING_VERSION, summarize, type FingeringSummary } from '../core/fingering';
import type { ShapeIndex } from '../core/chordMatch';
import type { TabSong } from '../core/types';
import type { SongFormat } from '../api/client';

export const MAX_FILE_BYTES = 1024 * 1024;

export type SongKind = 'bundled' | 'mine' | 'local';

export type LoadedSong = {
  id: string;
  kind: SongKind;
  title: string;
  format: SongFormat;
  /** Original bytes (GP / MusicXML) or alphaTex text, for saving to the backend. */
  source: Uint8Array;
  fileName: string;
  score: alphaTab.model.Score;
  adapted: AdaptedScore;
  song: TabSong; // fingered
  summary: FingeringSummary;
  tracks: { index: number; name: string }[];
};

export class SongLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SongLoadError';
  }
}

const EXT_FORMAT: Record<string, SongFormat> = {
  gp: 'gp', gp3: 'gp', gp4: 'gp', gp5: 'gp', gpx: 'gp',
  musicxml: 'musicxml', xml: 'musicxml', mxl: 'musicxml',
  alphatex: 'alphatex', atex: 'alphatex',
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXT_FORMAT).map((e) => `.${e}`).join(',');

export function formatFromFileName(name: string): SongFormat | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return EXT_FORMAT[ext] ?? null;
}

function parseScore(bytes: Uint8Array, format: SongFormat): alphaTab.model.Score {
  const settings = new alphaTab.Settings();
  try {
    if (format === 'alphatex') {
      const importer = new alphaTab.importer.AlphaTexImporter();
      importer.initFromString(new TextDecoder().decode(bytes), settings);
      return importer.readScore();
    }
    return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  } catch (e) {
    console.warn('alphaTab import failed', e);
    throw new SongLoadError(
      format === 'alphatex'
        ? "Couldn't read that tab."
        : "Couldn't read that file. Supported: Guitar Pro (.gp3–.gp, .gpx) and MusicXML (.musicxml, .xml, .mxl).",
    );
  }
}

function finish(
  base: Omit<LoadedSong, 'adapted' | 'song' | 'summary' | 'tracks' | 'score'>,
  score: alphaTab.model.Score,
  shapes: ShapeIndex,
  trackIndex?: number,
  precomputed?: TabSong,
): LoadedSong {
  const s = score as unknown as SScore;
  let adapted: AdaptedScore;
  try {
    adapted = scoreToTabSong(s, trackIndex);
  } catch (e) {
    throw new SongLoadError((e as Error).message);
  }
  // Reuse stored fingering only if it lines up beat-for-beat with this parse.
  const usable = precomputed && precomputed.beats.length === adapted.song.beats.length;
  const song = usable ? precomputed : assignFingering(adapted.song, shapes);
  applyChordNames(adapted, song);
  return {
    ...base,
    title: base.title || song.title,
    score,
    adapted,
    song,
    summary: summarize(song),
    tracks: listGuitarTracks(s),
  };
}

export function loadFromBytes(opts: {
  bytes: Uint8Array;
  fileName: string;
  id: string;
  kind: SongKind;
  title?: string;
  shapes: ShapeIndex;
  trackIndex?: number;
  format?: SongFormat;
  precomputed?: TabSong;
}): LoadedSong {
  if (opts.bytes.byteLength > MAX_FILE_BYTES) throw new SongLoadError('That file is larger than 1 MB.');
  const format = opts.format ?? formatFromFileName(opts.fileName);
  if (!format) throw new SongLoadError('Unsupported file type. Use .gp3/.gp4/.gp5/.gpx/.gp, .musicxml/.xml/.mxl.');
  const score = parseScore(opts.bytes, format);
  return finish(
    { id: opts.id, kind: opts.kind, title: opts.title ?? '', format, source: opts.bytes, fileName: opts.fileName },
    score,
    opts.shapes,
    opts.trackIndex,
    opts.precomputed,
  );
}

/** Pasted ASCII → alphaTex, so it renders in the same alphaTab player as uploaded files. */
export function loadFromAscii(opts: { text: string; title: string; id: string; kind: SongKind; shapes: ShapeIndex }): LoadedSong {
  let tab: TabSong;
  try {
    tab = parseAsciiTab(opts.text, opts.title || 'Pasted tab');
  } catch (e) {
    throw new SongLoadError((e as Error).message);
  }
  const tex = toAlphaTex(tab);
  const bytes = new TextEncoder().encode(tex);
  return loadFromBytes({ bytes, fileName: `${slugify(tab.title)}.alphatex`, id: opts.id, kind: opts.kind, title: tab.title, shapes: opts.shapes, format: 'alphatex' });
}

/** Re-runs the pipeline for another track of an already-loaded song. */
export function switchTrack(song: LoadedSong, trackIndex: number, shapes: ShapeIndex): LoadedSong {
  const score = parseScore(song.source, song.format);
  return finish({ id: song.id, kind: song.kind, title: song.title, format: song.format, source: song.source, fileName: song.fileName }, score, shapes, trackIndex);
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song';
}

export function summaryText(s: FingeringSummary): string {
  const parts = [`${s.beats} beats`];
  parts.push(`${s.chordsMatched} chord${s.chordsMatched === 1 ? '' : 's'} matched`);
  if (s.fromFile) parts.push(`${s.fromFile} fingered by the file`);
  parts.push(`${s.handShifts} hand shift${s.handShifts === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export { FINGERING_VERSION };

// ---- Bundled songs ---------------------------------------------------------------------------

export type BundledSong = {
  slug: string;
  title: string;
  composer: string;
  file: string;
  format: 'ascii' | SongFormat;
  credit: string;
  level: string;
};

export async function fetchBundledIndex(): Promise<BundledSong[]> {
  const res = await fetch('/songs/index.json');
  if (!res.ok) throw new SongLoadError("Couldn't load the bundled song list.");
  return res.json();
}

export async function loadBundled(entry: BundledSong, shapes: ShapeIndex): Promise<LoadedSong> {
  const res = await fetch(`/songs/${entry.file}`);
  if (!res.ok) throw new SongLoadError(`Couldn't load “${entry.title}”.`);
  if (entry.format === 'ascii') {
    return loadFromAscii({ text: await res.text(), title: entry.title, id: entry.slug, kind: 'bundled', shapes });
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return loadFromBytes({ bytes, fileName: entry.file, id: entry.slug, kind: 'bundled', title: entry.title, shapes, format: entry.format });
}
