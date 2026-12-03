// Postgres implementation of Repo. Parameterized queries only.
import pg from 'pg';
import type { ChordShape, NewSession, NewSong, Progress, Repo, SongMeta, SongRecord } from './types.js';
import { SCHEMA_SQL } from './schema.js';

type SongRow = {
  id: string;
  title: string;
  artist: string | null;
  format: SongMeta['format'];
  size_bytes: number | null;
  created_at: Date;
};

function toMeta(r: SongRow): SongMeta {
  return {
    id: r.id,
    title: r.title,
    artist: r.artist,
    format: r.format,
    sizeBytes: r.size_bytes ?? 0,
    createdAt: r.created_at.toISOString(),
  };
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    // Neon requires TLS (with a publicly trusted certificate, so verify it); local Postgres usually doesn't.
    ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: true },
  });
}

export async function migrate(pool: pg.Pool): Promise<void> {
  await pool.query(SCHEMA_SQL);
}

export class PgRepo implements Repo {
  constructor(private pool: pg.Pool) {}

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('select 1');
      return true;
    } catch {
      return false;
    }
  }

  async listChordShapes(): Promise<ChordShape[]> {
    const { rows } = await this.pool.query(
      'select voicing_key, shape_key, name, fingers, barre_fret, barre_from, barre_to, source from chord_shapes order by id',
    );
    return rows.map((r) => ({
      voicingKey: r.voicing_key,
      shapeKey: r.shape_key,
      name: r.name,
      fingers: r.fingers,
      barre: r.barre_fret === null ? null : { fret: r.barre_fret, fromString: r.barre_from, toString: r.barre_to },
      source: r.source,
    }));
  }

  async listSongs(owner: string): Promise<SongMeta[]> {
    const { rows } = await this.pool.query<SongRow>(
      'select id, title, artist, format, size_bytes, created_at from songs where owner_id = $1 order by created_at desc',
      [owner],
    );
    return rows.map(toMeta);
  }

  async createSong(owner: string, s: NewSong): Promise<SongMeta> {
    const { rows } = await this.pool.query<SongRow>(
      `insert into songs (owner_id, title, artist, format, data, fingered, fingering_version, size_bytes)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id, title, artist, format, size_bytes, created_at`,
      [owner, s.title, s.artist, s.format, s.data, JSON.stringify(s.fingered), s.fingeringVersion, s.data.length],
    );
    return toMeta(rows[0]);
  }

  async getSong(owner: string, id: string): Promise<SongRecord | null> {
    const { rows } = await this.pool.query(
      `select id, title, artist, format, size_bytes, created_at, data, fingered, fingering_version
       from songs where id = $1 and owner_id = $2`,
      [id, owner],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return { ...toMeta(r), data: r.data, fingered: r.fingered, fingeringVersion: r.fingering_version };
  }

  async updateFingering(owner: string, id: string, fingered: unknown, version: number): Promise<boolean> {
    const res = await this.pool.query(
      'update songs set fingered = $1, fingering_version = $2 where id = $3 and owner_id = $4',
      [JSON.stringify(fingered), version, id, owner],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async deleteSong(owner: string, id: string): Promise<boolean> {
    const res = await this.pool.query('delete from songs where id = $1 and owner_id = $2', [id, owner]);
    return (res.rowCount ?? 0) > 0;
  }

  async createSession(owner: string, s: NewSession): Promise<void> {
    await this.pool.query(
      `insert into practice_sessions (owner_id, song_id, started_at, duration_s, beats_completed, beats_total, tempo_pct)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [owner, s.songId, s.startedAt, s.durationS, s.beatsCompleted, s.beatsTotal, s.tempoPct],
    );
  }

  async progress(owner: string, songId: string): Promise<Progress> {
    const { rows } = await this.pool.query(
      `select count(*)::int as sessions,
              coalesce(sum(duration_s), 0)::int as total_seconds,
              coalesce(max(case when beats_total > 0 then 100.0 * beats_completed / beats_total end), 0)::float as best_pct,
              max(started_at) as last
       from practice_sessions where owner_id = $1 and song_id = $2`,
      [owner, songId],
    );
    const r = rows[0];
    return {
      sessions: r.sessions,
      totalSeconds: r.total_seconds,
      bestPct: Math.min(100, r.best_pct),
      lastPracticedAt: r.last ? new Date(r.last).toISOString() : null,
    };
  }
}
