import { describe, expect, it, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import type { ChordShape } from '../src/types.js';
import { MemoryRepo } from '../src/memoryRepo.js';

// In-memory repository: the HTTP layer is tested without a database.
const SHAPES: ChordShape[] = [{ voicingKey: '300023', shapeKey: null, name: 'G', fingers: '300012', barre: null, source: 'chords-db' }];

const DEVICE = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const FINGERED = JSON.stringify({ title: 't', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], beats: [{ notes: [{ string: 1, fret: 3, finger: 3 }], position: 1 }] });
const MUSICXML = Buffer.from('<?xml version="1.0"?><score-partwise version="3.1"><part-list/></score-partwise>');

let repo: MemoryRepo;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  repo = new MemoryRepo(SHAPES);
  app = createApp({ repo, allowedOrigins: ['https://dontfret.vercel.app'], writeLimit: 1000 });
});

function upload(file: Buffer, name: string, format = 'musicxml', device = DEVICE) {
  return request(app)
    .post('/api/songs')
    .set('X-Device-Id', device)
    .field('title', 'My Song')
    .field('format', format)
    .field('fingered', FINGERED)
    .field('fingeringVersion', '1')
    .attach('file', file, name);
}

describe('POST /api/songs', () => {
  it('accepts a valid MusicXML upload', async () => {
    const res = await upload(MUSICXML, 'song.musicxml');
    expect(res.status).toBe(201);
    expect(res.body.song.title).toBe('My Song');
  });

  it('rejects oversize files with 413', async () => {
    const big = Buffer.concat([MUSICXML, Buffer.alloc(1024 * 1024 + 1, 32)]);
    const res = await upload(big, 'big.musicxml');
    expect(res.status).toBe(413);
    expect(repo.songs.size).toBe(0);
  });

  it('rejects formats outside the whitelist', async () => {
    const res = await upload(Buffer.from('MZ binary'), 'virus.exe', 'exe');
    expect(res.status).toBe(400);
  });

  it('rejects a file whose content does not match its format', async () => {
    const res = await upload(Buffer.from('just some text'), 'fake.musicxml');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/doesn't look like/);
  });

  it('rejects invalid fingered JSON', async () => {
    const res = await request(app)
      .post('/api/songs')
      .set('X-Device-Id', DEVICE)
      .field('title', 'x')
      .field('format', 'musicxml')
      .field('fingered', JSON.stringify({ beats: [{ notes: [{ string: 9, fret: 3 }] }] }))
      .field('fingeringVersion', '1')
      .attach('file', MUSICXML, 'a.xml');
    expect(res.status).toBe(400);
  });

  it('requires a device id', async () => {
    const res = await request(app).post('/api/songs').attach('file', MUSICXML, 'a.xml');
    expect(res.status).toBe(400);
  });
});

describe('songs are scoped to the device', () => {
  it('lists, fetches, updates and deletes only my songs', async () => {
    const created = (await upload(MUSICXML, 'song.xml')).body.song;
    expect((await request(app).get('/api/songs').set('X-Device-Id', DEVICE)).body.songs).toHaveLength(1);
    expect((await request(app).get('/api/songs').set('X-Device-Id', OTHER)).body.songs).toHaveLength(0);

    const got = await request(app).get(`/api/songs/${created.id}`).set('X-Device-Id', DEVICE);
    expect(got.status).toBe(200);
    expect(Buffer.from(got.body.song.data, 'base64').toString()).toContain('score-partwise');
    expect((await request(app).get(`/api/songs/${created.id}`).set('X-Device-Id', OTHER)).status).toBe(404);

    const put = await request(app)
      .put(`/api/songs/${created.id}/fingering`)
      .set('X-Device-Id', DEVICE)
      .send({ fingered: JSON.parse(FINGERED), fingeringVersion: 2 });
    expect(put.status).toBe(200);
    expect(repo.songs.get(created.id)?.fingeringVersion).toBe(2);

    expect((await request(app).delete(`/api/songs/${created.id}`).set('X-Device-Id', OTHER)).status).toBe(404);
    expect((await request(app).delete(`/api/songs/${created.id}`).set('X-Device-Id', DEVICE)).status).toBe(204);
  });
});

describe('sessions + progress', () => {
  it('logs sessions and aggregates progress for bundled slugs', async () => {
    const s = { songId: 'ode-to-joy', startedAt: new Date().toISOString(), durationS: 120, beatsCompleted: 30, beatsTotal: 60, tempoPct: 75 };
    expect((await request(app).post('/api/sessions').set('X-Device-Id', DEVICE).send(s)).status).toBe(201);
    const p = await request(app).get('/api/songs/ode-to-joy/progress').set('X-Device-Id', DEVICE);
    expect(p.body).toMatchObject({ sessions: 1, totalSeconds: 120, bestPct: 50 });
    expect((await request(app).post('/api/sessions').set('X-Device-Id', DEVICE).send({ ...s, tempoPct: 'fast' })).status).toBe(400);
  });
});

describe('misc', () => {
  it('health and chord shapes', async () => {
    expect((await request(app).get('/api/health')).body).toEqual({ ok: true, db: true });
    const shapes = await request(app).get('/api/chord-shapes');
    expect(shapes.body.shapes[0].voicingKey).toBe('300023');
  });

  it('CORS only allows the configured origin', async () => {
    const ok = await request(app).get('/api/health').set('Origin', 'https://dontfret.vercel.app');
    expect(ok.headers['access-control-allow-origin']).toBe('https://dontfret.vercel.app');
    const bad = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate-limits writes', async () => {
    const limited = createApp({ repo, allowedOrigins: [], writeLimit: 2 });
    const s = { songId: 'x', startedAt: new Date().toISOString(), durationS: 1, beatsCompleted: 0, beatsTotal: 1, tempoPct: 100 };
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await request(limited).post('/api/sessions').set('X-Device-Id', DEVICE).send(s)).status);
    expect(codes).toEqual([201, 201, 429]);
  });
});
