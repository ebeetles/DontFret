// Seeds chord_shapes from chords-db (MIT): `npm run seed -w server` with DATABASE_URL set.
import { createRequire } from 'node:module';
import { convertChordsDb, type ChordsDbChord } from '../src/chordsDb.js';
import { createPool, migrate } from '../src/pgRepo.js';

const require = createRequire(import.meta.url);
const guitar = require('@tombatossals/chords-db/lib/guitar.json') as { chords: Record<string, ChordsDbChord[]> };

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const shapes = convertChordsDb(guitar.chords);
console.log(`Converted ${shapes.length} voicings from chords-db.`);

const pool = createPool(url);
await migrate(pool);
const client = await pool.connect();
try {
  await client.query('begin');
  const BATCH = 200;
  for (let i = 0; i < shapes.length; i += BATCH) {
    const batch = shapes.slice(i, i + BATCH);
    const values: unknown[] = [];
    const rows = batch.map((s, j) => {
      values.push(s.voicingKey, s.shapeKey, s.name, s.fingers, s.barre?.fret ?? null, s.barre?.fromString ?? null, s.barre?.toString ?? null, s.source);
      const o = j * 8;
      return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8})`;
    });
    await client.query(
      `insert into chord_shapes (voicing_key, shape_key, name, fingers, barre_fret, barre_from, barre_to, source)
       values ${rows.join(', ')}
       on conflict (voicing_key, fingers) do update set
         shape_key = excluded.shape_key, name = excluded.name,
         barre_fret = excluded.barre_fret, barre_from = excluded.barre_from, barre_to = excluded.barre_to`,
      values,
    );
  }
  await client.query('commit');
  const { rows } = await client.query('select count(*)::int as n from chord_shapes');
  console.log(`chord_shapes now has ${rows[0].n} rows.`);
} catch (e) {
  await client.query('rollback');
  throw e;
} finally {
  client.release();
  await pool.end();
}
