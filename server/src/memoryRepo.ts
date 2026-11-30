// In-memory Repo for tests and for local development without a database (data is lost on
// restart). Never used in production.
import { randomUUID } from 'node:crypto';
import type { ChordShape, NewSession, NewSong, Progress, Repo, SongMeta, SongRecord } from './types.js';

type StoredSong = SongRecord & { owner: string };

function meta(s: StoredSong): SongMeta {
  return { id: s.id, title: s.title, artist: s.artist, format: s.format, sizeBytes: s.sizeBytes, createdAt: s.createdAt };
}

export class MemoryRepo implements Repo {
  songs = new Map<string, StoredSong>();
  sessions: (NewSession & { owner: string })[] = [];

  constructor(private shapes: ChordShape[] = []) {}

  async ping() {
    return true;
  }

  async listChordShapes() {
    return this.shapes;
  }

  async listSongs(owner: string) {
    return [...this.songs.values()]
      .filter((s) => s.owner === owner)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(meta);
  }

  async createSong(owner: string, s: NewSong) {
    const rec: StoredSong = {
      id: randomUUID(),
      owner,
      title: s.title,
      artist: s.artist,
      format: s.format,
      sizeBytes: s.data.length,
      createdAt: new Date().toISOString(),
      data: s.data,
      fingered: s.fingered,
      fingeringVersion: s.fingeringVersion,
    };
    this.songs.set(rec.id, rec);
    return meta(rec);
  }

  async getSong(owner: string, id: string) {
    const s = this.songs.get(id);
    return s && s.owner === owner ? s : null;
  }

  async updateFingering(owner: string, id: string, fingered: unknown, version: number) {
    const s = await this.getSong(owner, id);
    if (!s) return false;
    s.fingered = fingered;
    s.fingeringVersion = version;
    return true;
  }

  async deleteSong(owner: string, id: string) {
    return (await this.getSong(owner, id)) ? this.songs.delete(id) : false;
  }

  async createSession(owner: string, s: NewSession) {
    this.sessions.push({ ...s, owner });
  }

  async progress(owner: string, songId: string): Promise<Progress> {
    const mine = this.sessions.filter((s) => s.owner === owner && s.songId === songId);
    return {
      sessions: mine.length,
      totalSeconds: mine.reduce((a, s) => a + s.durationS, 0),
      bestPct: Math.min(100, Math.max(0, ...mine.map((s) => (s.beatsTotal ? (100 * s.beatsCompleted) / s.beatsTotal : 0)))),
      lastPracticedAt: mine.length ? mine.map((s) => s.startedAt).sort().at(-1)! : null,
    };
  }
}
