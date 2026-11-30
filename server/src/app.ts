// Express app factory. Identity = anonymous device id (X-Device-Id, a UUID). Not auth;
// it only scopes "my songs" to a browser.
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import type { ChordShape, Repo } from './types.js';
import {
  MAX_UPLOAD_BYTES,
  extensionMatches,
  fingeringUpdateSchema,
  isSongFormat,
  isUuid,
  sessionSchema,
  sniffMatches,
  tabSongSchema,
} from './validation.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type AppOptions = {
  repo: Repo;
  allowedOrigins: (string | RegExp)[];
  /** Max write requests per IP per 15 minutes. */
  writeLimit?: number;
};

const CHORD_CACHE_MS = 10 * 60 * 1000;

function owner(req: Request): string {
  const id = req.header('X-Device-Id');
  if (!isUuid(id)) throw new HttpError(400, 'Missing or invalid X-Device-Id header.');
  return id.toLowerCase();
}

function songId(req: Request): string {
  const id = req.params.id;
  if (!isUuid(id)) throw new HttpError(404, 'Song not found.');
  return id;
}

export function createApp({ repo, allowedOrigins, writeLimit = 60 }: AppOptions) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: (origin, cb) =>
        cb(null, !origin || allowedOrigins.some((o) => (typeof o === 'string' ? o === origin : o.test(origin)))),
      allowedHeaders: ['Content-Type', 'X-Device-Id'],
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '2mb' }));

  const writes = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: writeLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many changes in a short time. Try again in a few minutes.' },
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fieldSize: 2 * 1024 * 1024, fields: 10 },
  });

  app.get('/api/health', async (_req, res) => {
    res.json({ ok: true, db: await repo.ping() });
  });

  let chordCache: { at: number; shapes: ChordShape[] } | null = null;
  app.get('/api/chord-shapes', async (_req, res) => {
    if (!chordCache || Date.now() - chordCache.at > CHORD_CACHE_MS) {
      chordCache = { at: Date.now(), shapes: await repo.listChordShapes() };
    }
    res.set('Cache-Control', 'public, max-age=3600');
    res.json({ shapes: chordCache.shapes });
  });

  app.get('/api/songs', async (req, res) => {
    res.json({ songs: await repo.listSongs(owner(req)) });
  });

  app.post('/api/songs', writes, (req, res, next) => {
    // Resolve the owner before buffering a 1 MB body.
    try {
      owner(req);
    } catch (e) {
      return next(e);
    }
    upload.single('file')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        return next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(413, 'File is larger than 1 MB.') : new HttpError(400, err.message));
      }
      if (err) return next(err);
      next();
    });
  }, async (req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'No file uploaded.');
    const { format, title, artist, fingered, fingeringVersion } = req.body as Record<string, string | undefined>;
    if (!isSongFormat(format)) throw new HttpError(400, 'Unsupported format. Use gp, musicxml or alphatex.');
    if (!extensionMatches(format, file.originalname)) throw new HttpError(400, `File extension doesn't match format "${format}".`);
    if (!sniffMatches(format, file.buffer)) throw new HttpError(400, `That file doesn't look like a ${format} file.`);
    const cleanTitle = (title ?? '').trim().slice(0, 200);
    if (!cleanTitle) throw new HttpError(400, 'Title is required.');
    let parsedFingered: unknown;
    try {
      parsedFingered = JSON.parse(fingered ?? '');
    } catch {
      throw new HttpError(400, 'fingered must be JSON.');
    }
    const f = tabSongSchema.safeParse(parsedFingered);
    if (!f.success) throw new HttpError(400, 'fingered is not a valid fingered song.');
    const version = Number(fingeringVersion);
    if (!Number.isInteger(version) || version < 0) throw new HttpError(400, 'fingeringVersion must be a non-negative integer.');

    const meta = await repo.createSong(owner(req), {
      title: cleanTitle,
      artist: artist?.trim().slice(0, 200) || null,
      format,
      data: file.buffer,
      fingered: f.data,
      fingeringVersion: version,
    });
    res.status(201).json({ song: meta });
  });

  app.get('/api/songs/:id', async (req, res) => {
    const song = await repo.getSong(owner(req), songId(req));
    if (!song) throw new HttpError(404, 'Song not found.');
    const { data, ...rest } = song;
    res.json({ song: { ...rest, data: data.toString('base64') } });
  });

  app.put('/api/songs/:id/fingering', writes, async (req, res) => {
    const body = fingeringUpdateSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'Invalid fingering payload.');
    const ok = await repo.updateFingering(owner(req), songId(req), body.data.fingered, body.data.fingeringVersion);
    if (!ok) throw new HttpError(404, 'Song not found.');
    res.json({ ok: true });
  });

  app.delete('/api/songs/:id', writes, async (req, res) => {
    const ok = await repo.deleteSong(owner(req), songId(req));
    if (!ok) throw new HttpError(404, 'Song not found.');
    res.status(204).end();
  });

  app.post('/api/sessions', writes, async (req, res) => {
    const body = sessionSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'Invalid practice session.');
    await repo.createSession(owner(req), body.data);
    res.status(201).json({ ok: true });
  });

  app.get('/api/songs/:id/progress', async (req, res) => {
    // Bundled songs use a slug, uploaded songs a UUID.
    const id = req.params.id;
    if (!/^[a-z0-9-]{1,200}$/i.test(id)) throw new HttpError(404, 'Song not found.');
    res.json(await repo.progress(owner(req), id));
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found.')));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if ((err as { type?: string }).type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if ((err as { type?: string }).type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}
