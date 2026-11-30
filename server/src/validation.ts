// Request validation: format whitelist + content sniffing for uploads, zod schemas for JSON.
import { z } from 'zod';
import type { SongFormat } from './types.js';

export const MAX_UPLOAD_BYTES = 1024 * 1024;

const EXTENSIONS: Record<SongFormat, string[]> = {
  gp: ['gp', 'gp3', 'gp4', 'gp5', 'gpx'],
  musicxml: ['musicxml', 'xml', 'mxl'],
  alphatex: ['alphatex', 'atex', 'txt'],
};

export function isSongFormat(f: unknown): f is SongFormat {
  return f === 'gp' || f === 'musicxml' || f === 'alphatex';
}

export function extensionMatches(format: SongFormat, fileName: string): boolean {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  return EXTENSIONS[format].includes(ext);
}

/** Cheap magic-byte check so arbitrary binaries can't be stored as "songs". */
export function sniffMatches(format: SongFormat, data: Buffer): boolean {
  if (data.length === 0) return false;
  const head = data.subarray(0, 64);
  const isZip = head[0] === 0x50 && head[1] === 0x4b; // "PK" (GP7 .gp, compressed .mxl)
  switch (format) {
    case 'gp':
      return isZip || head.includes(Buffer.from('FICHIER GUITAR')) || head.subarray(0, 4).toString('latin1').startsWith('BCF');
    case 'musicxml': {
      if (isZip) return true;
      const text = data.subarray(0, 4096).toString('utf8');
      return /<score-(partwise|timewise)\b/.test(text);
    }
    case 'alphatex':
      return !data.includes(0) && data.subarray(0, 4096).toString('utf8').trim().length > 0;
  }
}

const note = z.object({
  string: z.number().int().min(1).max(6),
  fret: z.number().int().min(0).max(36).nullable(),
  finger: z.number().int().min(1).max(4).optional(),
});

const beat = z.object({
  notes: z.array(note).max(12),
  durationTicks: z.number().nonnegative().optional(),
  position: z.number().int().min(0).max(36).optional(),
  barre: z
    .object({
      fret: z.number().int().min(0).max(36),
      fromString: z.number().int().min(1).max(6),
      toString: z.number().int().min(1).max(6),
      finger: z.number().int().min(1).max(4),
    })
    .optional(),
  fingeringSource: z.enum(['file', 'chord', 'strategy']).optional(),
  chordName: z.string().max(40).optional(),
});

export const tabSongSchema = z.object({
  title: z.string().max(300),
  tuning: z.array(z.string().max(8)).max(12),
  beats: z.array(beat).max(20_000),
});

export const fingeringUpdateSchema = z.object({
  fingered: tabSongSchema,
  fingeringVersion: z.number().int().min(0).max(10_000),
});

export const sessionSchema = z.object({
  songId: z.string().min(1).max(200),
  startedAt: z.string().datetime(),
  durationS: z.number().int().min(0).max(24 * 3600),
  beatsCompleted: z.number().int().min(0).max(100_000),
  beatsTotal: z.number().int().min(0).max(100_000),
  tempoPct: z.number().int().min(1).max(200),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s);
