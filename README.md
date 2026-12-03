# Don't Fret

<!-- Everything above the line is yours to write (SPEC §9b). Replace each TODO; delete these comments. -->

**Live:** https://dont-fret-bu8t.vercel.app · **API:** https://dont-fret-api.onrender.com/api/health · **Video:** https://youtu.be/ryPMayuflFw

## What it does

Don't Fret is a guitar assistance tool aimed for new players as well as more advanced players to help them learn the instrument. Users are able to follow along to tabs of their choosing, and either play along with different speeds or go step by step when first learning. Dots will appear on their fretboard along with which finger to use, and there will be a line stretching from the dot to the finger so it's very clear for the user where the next note(s) are to play and how to get there.

## How to use it

Simply choose a tab or upload a tab to begin. Calibrate your fretboard using the button on the bottom right and follow instructions to lock in fretboard positioning. Start playing, follow the lines until your fingers are on the correct fret.

## Features I'm most proud of

The full working tab simulator feature makes the UX very nice in my opinion, as well as the main feature of connecting the lines makes it a lot easier to find the right fret rather than just highlighting the fret with dots.

## The part I Edited

I fixed a bug in arrival.ts where a missing fingertip counts the same as a finger that moved away, so the timer resets, meaning sometimes mediapipe will lose track of your finger for a single frame and it will reset and doesn't count your finger as on the correct fret. All we have to do instead is short circuit and return not arrived before resetting the timer if the fingertip is missing (often for only a split second due to mediapipe)

## How secrets are handled

Secrets are kept in a .env file thats gitignored

## How I used AI

I used Claude chat and Claude code, I had a mix of using the desktop app as well as the CLI. Claude Code generated most of the code, and claude chat helped brainstorm as well as draft the spec doc.

## Running it locally

See the setup notes at the bottom.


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

#### Local database (uploaded songs survive restarts)

A project-only Postgres in `server/.pgdata` (git-ignored) on port 5433, passwordless and
localhost-only, so it doesn't touch any other Postgres on the machine. Needs the Postgres
command-line tools (`brew install postgresql@16`). One-time setup:

```bash
npm run db:start -w server
```

```bash
printf 'DATABASE_URL=postgres://dontfret@localhost:5433/dontfret\n' > server/.env
```

```bash
printf 'VITE_API_URL=http://localhost:8790\n' > web/.env.local
```

```bash
npm run seed -w server
```

Then each time, in separate terminals: `npm run db:start -w server` (after a reboot),
`npm run dev:server`, and `npm run dev`. Stop the database with `npm run db:stop -w server`.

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

1. **Neon**: create a project and copy the connection string. Change its `sslmode=require` to
   `sslmode=verify-full` (same behaviour today, without pg's deprecation warning in the logs).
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
