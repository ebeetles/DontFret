export type SongFormat = 'gp' | 'musicxml' | 'alphatex';

export type SongMeta = {
  id: string;
  title: string;
  artist: string | null;
  format: SongFormat;
  sizeBytes: number;
  createdAt: string;
};

export type SongRecord = SongMeta & { data: Buffer; fingered: unknown; fingeringVersion: number };

export type NewSong = {
  title: string;
  artist: string | null;
  format: SongFormat;
  data: Buffer;
  fingered: unknown;
  fingeringVersion: number;
};

export type NewSession = {
  songId: string;
  startedAt: string;
  durationS: number;
  beatsCompleted: number;
  beatsTotal: number;
  tempoPct: number;
};

export type Progress = { sessions: number; totalSeconds: number; bestPct: number; lastPracticedAt: string | null };

/** Same shape the web client's chord index uses (camelCase). */
export type ChordShape = {
  voicingKey: string;
  shapeKey: string | null;
  name: string;
  fingers: string;
  barre: { fret: number; fromString: number; toString: number } | null;
  source: string;
};

/** Data access, so the HTTP layer can be tested with an in-memory fake (no DB in CI). */
export interface Repo {
  ping(): Promise<boolean>;
  listChordShapes(): Promise<ChordShape[]>;
  listSongs(owner: string): Promise<SongMeta[]>;
  createSong(owner: string, song: NewSong): Promise<SongMeta>;
  getSong(owner: string, id: string): Promise<SongRecord | null>;
  updateFingering(owner: string, id: string, fingered: unknown, version: number): Promise<boolean>;
  deleteSong(owner: string, id: string): Promise<boolean>;
  createSession(owner: string, s: NewSession): Promise<void>;
  progress(owner: string, songId: string): Promise<Progress>;
}
