# Don't Fret

<!-- Project write-up goes here (written by the author, per SPEC §9b). -->

---

## AI-generated documentation: technical setup notes

> Drafted by Claude (AI) during the agent build. Everything above the line is the author's.

### Layout

```
web/      Vite + React + TS frontend (deployed on Vercel)
  src/core     pure logic + tests: homography, fretboard, asciiTab, scoreAdapter, alphaTex,
               chordMatch, fingering, overlayModel, arrival
  src/vision   MediaPipe wrapper, One-Euro smoothing, fretting-hand selection, simulated demo view
  src/app      load-time pipeline (parse → fingering), chord index loading, calibration storage
  src/ui       React components (library, calibration, practice/play mode, alphaTab strip)
  src/data     bundled fallback chord shapes (32)
  public/songs bundled tabs + index.json
  public/demo  demo clip slot (see public/demo/README.md)
server/   Express + TS API (deployed on Render), Postgres on Neon
  src/         app factory, Postgres + in-memory repositories, validation, chords-db conversion
  scripts/     seed-chord-shapes.ts
```

### Run locally

Requires Node 22.12+.

```bash
npm install
```

Frontend only (offline mode: bundled songs + built-in chord set):

```bash
npm run dev
```

API without a database (in-memory store, chord shapes loaded straight from chords-db, data lost
on restart), on port 8790:

```bash
npm run dev:server
```

Frontend talking to that API:

```bash
VITE_API_URL=http://localhost:8790 npm run dev
```

With a real database: copy `.env.example` to `server/.env`, set `DATABASE_URL`, then seed the
chord shapes once (the schema is created automatically on first run):

```bash
npm run seed -w server
```

### Checks (same as CI)

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

### Files for testing uploads

`samples/` has upload test files, so you don't need Guitar Pro: each bundled song as a Guitar Pro 7
`.gp` file plus a MusicXML file, all of which should open, and two files that should be refused
with a message (`reject-*`). To regenerate them:

```bash
npm run samples -w web
```

### Deploy

1. **Neon**: create a project and copy the connection string.
2. **Render**: New → Blueprint → this repo (uses `render.yaml`). Set `DATABASE_URL` and
   `ALLOWED_ORIGIN` (the Vercel URL, comma-separated if several). Then run the seed once from your
   machine with the same `DATABASE_URL`: `npm run seed -w server`.
3. **Vercel**: import the repo, Root Directory = `web`, framework Vite. Set `VITE_API_URL` to the
   Render URL. HTTPS is required for the webcam.
4. Demo clip: drop `demo.mp4` + `calibration.json` into `web/public/demo/` (format in the README
   there). Until then the demo uses a simulated guitar and hand.

### How the pieces fit

- **Load time (once per song):** file → alphaTab importer (GP / MusicXML) or ASCII parser →
  alphaTex → alphaTab → `scoreAdapter` → `TabSong` → `assignFingering` (file fingering → chord
  match → greedy positions) → fingered `TabSong`, saved with `fingering_version`.
- **Play time (per frame):** video → MediaPipe fingertips (fretting hand = most fingertips inside
  the calibrated neck quad) → One-Euro smoothing; calibration taps → homography → fretboard
  geometry → `buildOverlay` for the current beat → canvas. Play mode never recomputes fingering.
- **String order:** guitarist convention everywhere (1 = high E). alphaTab numbers from the low
  string and chords-db lists low → high; each is converted in exactly one adapter
  (`scoreAdapter.ts`, `server/src/chordsDb.ts`) and covered by tests.
- **Fingering strategy:** `PositionStrategy` is pluggable; only `greedyPositions` is implemented.
  `positionCost` (shift + stretch + height) and `totalCost` are shared so another strategy can be
  compared on the same cost model.
- **Identity:** an anonymous device UUID in localStorage, sent as `X-Device-Id`. This is not
  authentication; it only scopes "My songs".

### Bundled songs

Generated as original exercises or public-domain melodies (Beethoven's Ode to Joy, the anonymous
Romanza), so no third-party transcriptions are redistributed. To add classtab.org studies, save the
`.txt` into `web/public/songs/`, add an entry to `index.json` with `"format": "ascii"`, and credit
the transcriber in `credit`.

### Keyboard shortcuts

Space next beat / play-pause · ← → step · P step ↔ play-along · A auto-advance · [ ] loop A/B ·
\ clear loop · C recalibrate · M mirror · G grid · ? help.
