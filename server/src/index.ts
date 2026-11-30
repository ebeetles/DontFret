import { createRequire } from 'node:module';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool, migrate, PgRepo } from './pgRepo.js';
import { MemoryRepo } from './memoryRepo.js';
import { convertChordsDb, type ChordsDbChord } from './chordsDb.js';
import type { Repo } from './types.js';

const config = loadConfig();
let repo: Repo;

if (config.databaseUrl) {
  const pool = createPool(config.databaseUrl);
  try {
    await migrate(pool);
  } catch (e) {
    // Keep serving /api/health so the frontend can report the problem instead of hanging.
    console.error('Migration failed:', (e as Error).message);
  }
  repo = new PgRepo(pool);
} else if (!config.production) {
  // Local development without Postgres: in-memory store, chord shapes straight from chords-db.
  const require = createRequire(import.meta.url);
  const guitar = require('@tombatossals/chords-db/lib/guitar.json') as { chords: Record<string, ChordsDbChord[]> };
  repo = new MemoryRepo(convertChordsDb(guitar.chords));
  console.warn('DATABASE_URL not set: using an in-memory store (data is lost on restart).');
} else {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const app = createApp({ repo, allowedOrigins: config.allowedOrigins });
app.listen(config.port, () => {
  console.log(`Don't Fret API listening on :${config.port}`);
});
