// Idempotent schema, applied on boot (CREATE ... IF NOT EXISTS).
export const SCHEMA_SQL = `
create extension if not exists pgcrypto;

create table if not exists songs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  title text not null,
  artist text,
  format text not null check (format in ('gp', 'musicxml', 'alphatex')),
  data bytea not null,
  fingered jsonb not null,
  fingering_version int not null,
  size_bytes int,
  created_at timestamptz not null default now()
);
create index if not exists songs_owner_idx on songs (owner_id, created_at desc);

create table if not exists practice_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  song_id text not null,
  started_at timestamptz,
  duration_s int,
  beats_completed int,
  beats_total int,
  tempo_pct int
);
create index if not exists practice_sessions_owner_song_idx on practice_sessions (owner_id, song_id);

create table if not exists chord_shapes (
  id serial primary key,
  voicing_key text not null,
  shape_key text,
  name text not null,
  fingers text not null,
  barre_fret int,
  barre_from int,
  barre_to int,
  source text not null default 'chords-db',
  unique (voicing_key, fingers)
);
create index if not exists chord_shapes_voicing_idx on chord_shapes (voicing_key);
create index if not exists chord_shapes_shape_idx on chord_shapes (shape_key);
`;
