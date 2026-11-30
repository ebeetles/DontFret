# SPEC: Don't Fret

A web app that uses your laptop webcam to teach guitar. You load a tab and calibrate the
fretboard once. The app then overlays the next notes directly on the live video of your
guitar, with thin lines from each fingertip to where that finger goes next. The first time
through a song, all you have to do is connect the lines.

15-114 Project 3 (Capstone 2). Due **Wed 12/2 11:59 PM**. Oral exam 12/3–12/5.

---

## 1. Goals

- A beginner can learn a song by connecting the lines, with no tab reading required.
- An experienced player can learn a new song faster (loop, slow down, next-note lookahead).
- Works with tabs people already have: Guitar Pro / MusicXML upload, or pasted ASCII tab.
- Fingering is sensible: real chord shapes for chords, minimal hand movement for single-note lines.
- Graders can see it working without owning a guitar (demo mode).

## 2. Non-goals (explicitly out of scope)

- Other instruments. (README note: an instrument = a plane + a note→position map.)
- Sheet music from PDFs or images (OMR).
- Integrating the Songsterr / Ultimate Guitar APIs, or hosting copyrighted songs publicly.
- User accounts / auth.
- Polyphonic pitch detection.
- RAG / embeddings for chord lookup. Voicings are exact structured keys, so a structured lookup is used.
- Capo handling and non-standard tunings for chord matching (the overlay still works with any
  tuning, since it only needs string + fret; chord matching is skipped unless the tuning is standard).
- Left-handed guitars need no special mode: the calibration taps are semantic (nut / 12th,
  low-E / high-E edge), so orientation falls out of the homography. Verify once.

---

## 3. Architecture

```
┌──────────────────────── web/  (Vite + React + TS, deployed on Vercel) ───────────────────────┐
│                                                                                              │
│  ── LOAD TIME (once per song) ─────────────────────────────────────────────────────────────  │
│  Tab input ──► Parser ──► TabSong ──► Fingering pipeline ──► fingered TabSong ──► (save)     │
│  (GP/MusicXML | ASCII)                  │ 1. explicit fingering from file                    │
│                                         │ 2. chord-shape match (shape index)                 │
│                                         │ 3. position strategy (greedy → later my DP)        │
│                                         ▼                                                    │
│  ── PLAY TIME (per frame) ─────────────────────────────────────────────────────────────────  │
│  Video source ──► HandTracker (MediaPipe) ──► fingertips (smoothed) ─┐                       │
│  (webcam | demo clip)                                                ▼                       │
│        └──► Calibration (4 taps) ──► Homography H ──► Fretboard geometry ──► Overlay canvas  │
│                                                                      ▲                       │
│  alphaTab (tab render + cursor) ──► current / next beat (fingered) ──┘                       │
│                                                                                              │
│  API client: timeouts + friendly errors; bundled songs + bundled common chords work offline  │
└──────────────────────────────────────────────────┬───────────────────────────────────────────┘
                                                   │ fetch (CORS: Vercel origin only)
┌──────────────────── server/  (Express + TS, Render web service) ─────────────────┐
│  /api/health  /api/songs  /api/sessions  /api/chord-shapes   (DATABASE_URL env)  │
└───────────────────────────────────────────────────┬──────────────────────────────┘
                                                    │
                     Postgres on Neon (free tier, persists; Render's free PG expires in 30 days)
                     tables: songs · practice_sessions · chord_shapes
```

**Design rules**
- **Fingering is computed once at load / upload time, never during play.** The tab is known in
  advance, so play mode only reads the precomputed fingers. No lag, deterministic.
- **The frontend never depends on the backend.** Demo mode, bundled songs and a bundled set of
  ~30 common chord shapes work even when Render is cold-starting (~30–60 s) or down. The UI shows
  "waking up the server…" instead of hanging.

### Repo layout

```
/web
  /src/core     pure logic (all tested): homography, fretboard, asciiTab, scoreAdapter,
                alphaTex, chordMatch, fingering, overlayModel, arrival
  /src/vision   MediaPipe wrapper, smoothing
  /src/ui       React components
  /src/data     bundled common chord shapes (fallback index)
  /public/demo  demo clip + its saved calibration JSON
  /public/songs bundled public-domain tabs
/server
  /src          Express API
  /scripts      seed-chord-shapes.ts (from chords-db)
/.github/workflows/ci.yml
README.md  prompt_log.md  REFLECTION.md  SPEC.md  REVIEW.md  .env.example
```

---

## 4. Core logic (pure functions, all tested)

### 4.1 Internal note model

```ts
// Guitarist convention: string 1 = high E, string 6 = low E. Fret 0 = open, null = muted.
type Finger  = 1 | 2 | 3 | 4;              // index, middle, ring, pinky (thumb not used)
type TabNote = { string: 1|2|3|4|5|6; fret: number | null; finger?: Finger };
type Barre   = { fret: number; fromString: number; toString: number; finger: Finger };
type Beat    = {
  notes: TabNote[];
  durationTicks?: number;
  position?: number;                       // hand position p (index finger's fret)
  barre?: Barre;
  fingeringSource?: 'file' | 'chord' | 'strategy';
  chordName?: string;                      // e.g. "G", shown in the UI when matched
};
type TabSong = { title: string; tuning: string[]; beats: Beat[] };
```

⚠️ **String-order gotchas (verify early, cover with tests):** alphaTab's internal model may
number strings from the lowest string, while alphaTex and guitarists number from the highest.
chords-db fret strings may also be ordered high→low. All conversions happen in one adapter
module per source.

### 4.2 Homography: `core/homography.ts`

- `computeHomography(src: Pt[4], dst: Pt[4]): Mat3`. Direct Linear Transform: 8×8 linear
  system with h33 = 1, solved with Gaussian elimination (partial pivoting).
- `applyHomography(H, p): Pt` with the divide by w.
- Rejects degenerate quads (collinear / self-intersecting taps).

### 4.3 Fretboard geometry: `core/fretboard.ts`

Use **physical fretboard-plane coordinates** (normalized by scale length L), not a unit rectangle.
The neck tapers, and mapping the trapezoid to a rectangle would add fake perspective and throw
the fret spacing off by roughly 20%.

- x along the neck: nut at x = 0, 12th fret at x = 0.5 (exactly half the scale length).
- Fret n at `x_n = 1 − 2^(−n/12)`.
- Width grows linearly from the nut width to the 12th-fret width. Presets: electric ≈ 43→52 mm,
  classical ≈ 52→62 mm; scale ≈ 648 / 650 mm; all normalized by L.
- String i sits at a fixed fraction across the width (with a small edge inset).
- Press point for fret n: between fret n−1 and n, ~70% of the way toward fret n.
- Calibration corners in plane coords: (0, ±w_nut/2), (0.5, ±w_12/2). H maps plane → screen.

### 4.4 ASCII tab parser: `core/asciiTab.ts`

- Finds 6-line string blocks (`e|--3--|`, `E|`, `B|`, no-label variants).
- Column-aligned scan → beats. Handles multi-digit frets (`10`, `12`) and `x` = muted. Ignores
  techniques (`h p b / \ ~`) for the MVP without crashing on them.
- No rhythm in ASCII → equal durations; play mode is step-based for these.
- Tested against 3–5 real classtab.org files (comment lines, rhythm lines, repeats).

### 4.4b Score import adapter: `core/scoreAdapter.ts`

GP / MusicXML files are parsed by **alphaTab's importer** (not by us). This adapter converts
alphaTab's `Score` → `TabSong` and keeps a **map from alphaTab beat id → TabSong beat index**,
which is how play mode finds the fingered beat for whatever beat alphaTab's cursor is on.
- Track: default to the first guitar track; show a track picker if there are several.
- Voice 0 only for the MVP.
- Tied-note continuations are not new targets (they keep the previous beat's dots, no new lines).
- Rest beats are skipped in step mode.
- Repeats: playback expands them; the beat-id map handles that, with no duplication in TabSong.
- MusicXML with no string/fret data (pitch only) → friendly "this file has no tab data" message.
  Pitch → string/fret assignment is out of scope.
- Frets above 12 are extrapolated through the same homography (same plane). They may fall
  outside the camera's view; clamp and show an edge indicator.

### 4.5 TabSong → alphaTex: `core/alphaTex.ts`

Pasted ASCII tabs render in the same alphaTab player as uploaded files, so there's one play-mode code path.

### 4.6 Chord-shape matching: `core/chordMatch.ts`

Applied to every beat with **2+ fretted notes**. Same-beat notes only for the MVP (arpeggios
spread across beats are a known limitation).

- **Voicing key:** 6-char fret pattern, high E → low E, `x` for unplayed, e.g. G = `300023`.
- **Shape key** (for movable shapes): subtract the lowest fretted fret from all fretted strings.
  Open strings make a shape non-movable.
- **Tier 1, exact:** voicing key → shape index → fingers (+ barre).
- **Tier 2, movable:** shape key → movable shapes → shift the fingers/barre to the actual fret.
- **Tier 3, near:** candidates sharing ≥ N−1 notes (the tab omits or adds a string). Score by
  overlap, accept the best one above a threshold, and only keep fingers for notes actually present.
- **No match** → leave the beat to the position strategy (§4.7).
- Output: sets `finger` on each note, `barre`, `position`, `chordName`,
  `fingeringSource = 'chord'`.

**Shape index source:** `chord_shapes` table (seeded from **chords-db**, MIT, which has
frets + fingers + barres per voicing), served by `GET /api/chord-shapes` and cached in
localStorage. Fallback when the backend is unavailable: bundled ~30 common open + barre shapes in
`src/data`. (Alternative seed: the UCI "Guitar Chords finger positions" dataset, 2633 chords.)

### 4.7 Fingering pipeline: `core/fingering.ts`

Order of precedence per beat:
1. **Explicit fingering from the file** (some GP / classtab tabs include it) → `fingeringSource = 'file'`.
2. **Chord match** (§4.6) → `'chord'`.
3. **Position strategy** for everything left (mostly single-note lines) → `'strategy'`.

Beats resolved by steps 1–2 become **anchors**: their hand position is fixed, and the
strategy only decides positions for the remaining beats, given those anchors.

**Agent instructions:** implement ONLY the greedy strategy, structured so it can be swapped:
```ts
type PositionStrategy = (beats: Beat[], anchors: (number | null)[]) => number[]; // p per beat
export const greedyPositions: PositionStrategy;   // respects anchors; keeps p if notes fit [p, p+3], else minimal shift
export function positionCost(prev: number, cur: number, beat: Beat): number;     // shift + stretch + height penalty
export function fingersFromPositions(beats: Beat[], positions: number[]): Beat[]; // finger = fret − p + 1, same-fret rules
export function assignFingering(song: TabSong, shapes: ShapeIndex,
                                strategy: PositionStrategy = greedyPositions): TabSong;
export function totalCost(beats: Beat[], positions: number[]): number;
```
- Same fret on several strings at p → index barre; at p+1..p+3 → adjacent fingers in string order.
- Greedy must use `positionCost`, so totals are comparable with a later strategy.
- **Do not implement a DP strategy.** That's reserved for manual work (§9).

### 4.8 Fingering → what's drawn: `core/overlayModel.ts`

Turns a fingered beat + fretboard geometry + H into screen-space draw instructions:
- One dot per fretted note at its press point (§4.3), colored by finger
  (1 blue, 2 green, 3 orange, 4 purple), labeled with the finger number.
- Barre → a rounded bar across `fromString..toString` at the barre fret, in the barre finger's color.
- Open string → ring just behind the nut; muted → "×" at the nut.
- Finger-line targets: for each finger used in the beat, its target point (for a barre finger,
  the bar's midpoint).
- Ghost dots for the next 1–2 beats (same mapping, low opacity, no lines).
- Chord name label near the nut when `chordName` is set.

### 4.9 Arrival check: `core/arrival.ts`

- `hasArrived(fingertip, target, tolPx, dwellMs)`: true when inside the radius continuously for
  the dwell time (passing through doesn't count). The tolerance scales with the on-screen fret width.

---

## 5. Vision: `vision/`

- `@mediapipe/tasks-vision` HandLandmarker, VIDEO mode, up to 2 hands.
- Fingertips: landmarks 8 / 12 / 16 / 20 → fingers 1 / 2 / 3 / 4.
- **Fretting-hand selection:** the hand with the most fingertips inside the (expanded)
  calibrated fretboard quad, not the handedness label (it flips with mirroring).
- Smoothing: EMA or One-Euro filter on landmarks.
- **Fallback:** no fretting hand for >0.5 s → numbered dots only, no lines.

---

## 6. Frontend UX

### 6.1 Calibration flow
1. Camera permission screen (explain why; handle denied / no camera).
2. Guided taps: a diagram highlights the next corner to tap
   (nut low-E edge → nut high-E edge → 12th low-E edge → 12th high-E edge).
3. Confirmation: fret lines + strings drawn over the video; corners draggable to fine-tune.
4. Guitar preset (electric / acoustic / classical).
5. Saved to localStorage. `C` = recalibrate. Mirror toggle.

### 6.2 Play mode
- Top: alphaTab tab strip with cursor (Songsterr-like), auto-scrolling. Chord names above chord beats.
- Main: video + overlay (§4.8).
  - **Finger lines:** thin line from each needed fingertip to its target; brighter/thicker as
    the note approaches; green on arrival.
- Modes:
  - **Step mode** (default for learning): advance on Space / click, or automatically when every
    required finger has arrived (finger-based wait mode, no audio needed).
  - **Play-along:** alphaTab playback, speed slider 25–100%, overlay follows the cursor.
- A/B loop on a section.
- `?` opens the keyboard-shortcut help.

### 6.3 Library
- Bundled songs: public-domain Sor / Carcassi studies from classtab.org (credited) + 1–2 riffs
  written in TuxGuitar.
- "My songs" from the backend; upload `.gp3–.gp` / `.musicxml` / `.mxl`; "paste ASCII tab".
- On load / upload: parse → fingering pipeline → show a short summary ("12 chords matched,
  3 hand shifts") → save the fingered song.
- Per-song progress from practice sessions.

### 6.4 Demo mode
- A landing-page button plays a recorded clip of me playing through the **same pipeline**
  (video element instead of the webcam), with a saved calibration.
- Short, compressed (~720p, <15 MB), in `/public/demo`.

### 6.5 Error states (each gets a human message, never a frozen canvas)
Camera denied · no camera · MediaPipe model failed to load · hand not detected · degenerate
calibration · unparseable / unsupported file · file too large · backend asleep / down (bundled
songs + chords still work) · chord index unavailable (fallback set used, noted in the UI) ·
save failed (retry).

---

## 7. Backend: `server/`

Express + TypeScript on Render; Postgres on Neon. Identity = **anonymous device ID** (UUID in
localStorage, sent as `X-Device-Id`). Not auth (the README says so); it just scopes "my songs".

### Tables
```sql
songs (
  id uuid pk, owner_id uuid not null, title text not null, artist text,
  format text check (format in ('gp','musicxml','alphatex')),
  data bytea not null,              -- original file, re-rendered by alphaTab
  fingered jsonb not null,          -- output of the fingering pipeline (per-beat fingers/barre/position)
  fingering_version int not null,   -- bump when the pipeline changes (e.g. greedy → DP);
                                    -- the client recomputes + re-saves if stored < current
  size_bytes int, created_at timestamptz default now()
)
practice_sessions (
  id uuid pk, owner_id uuid not null, song_id text not null,   -- bundled songs use a slug
  started_at timestamptz, duration_s int, beats_completed int, beats_total int, tempo_pct int
)
chord_shapes (
  id serial pk,
  voicing_key text not null,        -- e.g. '300023' (high E → low E, x = unplayed)
  shape_key text,                   -- relative pattern for movable shapes, null if it uses open strings
  name text not null,               -- e.g. 'G', 'Am7'
  fingers text not null,            -- e.g. '300012' for G (high E → low E; 0 = open/unfretted)
  barre_fret int, barre_from int, barre_to int,
  source text not null default 'chords-db',   -- 'chords-db' | 'llm' (stretch)
  unique (voicing_key, fingers)
)
-- indexes on voicing_key and shape_key
```

### Endpoints
| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | for the wake-up check |
| GET | `/api/chord-shapes` | full shape index (small; cached by the client) |
| GET | `/api/songs` | list mine (metadata only) |
| POST | `/api/songs` | `multipart/form-data`: file + metadata + fingered JSON + fingering_version; ≤ 1 MB; format whitelist; validated |
| PUT | `/api/songs/:id/fingering` | replace a stale fingered JSON (owner only) |
| GET | `/api/songs/:id` | file + fingered JSON (owner only) |
| DELETE | `/api/songs/:id` | owner only |
| POST | `/api/sessions` | log a practice session |
| GET | `/api/songs/:id/progress` | aggregate stats |

`server/scripts/seed-chord-shapes.ts` imports chords-db's guitar data, converts it to the voicing /
shape keys above (watch the string order), and upserts it into `chord_shapes`.

### Secrets / safety
- `DATABASE_URL`, `ALLOWED_ORIGIN` (and later `LLM_API_KEY`) from env via the Render dashboard.
  `.env` is gitignored; `.env.example` is committed. Nothing secret ever reaches the frontend.
- CORS locked to the Vercel origin. Basic rate limit on writes. Parameterized queries only.

### Stretch: LLM fallback for unmatched voicings
`POST /api/chord-shapes/resolve { voicing_key }`: check the DB → if missing, ask an LLM for a
fingering → **validate with rules** (≤ 1 finger per string, no finger on two different frets,
span ≤ 4–5 frets, barre consistency) → store it with `source = 'llm'` → return it. Each odd shape costs
one call, ever. Key stays server-side. (This also adds "third-party API with secure keys".)

---

## 7b. Setup gotchas (read before scaffolding)

- **npm workspaces** at the root (`web`, `server`) so CI runs one install and one test command.
- **alphaTab under Vite** needs its font + soundfont + worker assets served correctly. Use
  alphaTab's official bundler/Vite plugin, or copy the assets into `public/` and set the paths
  explicitly. Get a GP file rendering first, before building anything on top of it.
- **MediaPipe** wasm + `hand_landmarker.task` model: load from the official CDN or self-host in
  `public/`. Show a loading state; handle a failed load (§6.5).
- **Webcam requires a secure context:** localhost in dev, HTTPS on Vercel. No plain-HTTP previews.
- **Render free tier sleeps:** the frontend pings `/api/health` on load and shows "waking up…".
- Never commit `.env`. Add `.env` to `.gitignore` in the very first commit.

---

## 8. Tests & CI

Vitest (web) + Vitest/supertest (server). The rubric needs 3–5; aiming for:
1. `fretboard`: 12th fret at x = 0.5; fret spacing shrinks monotonically; press point between frets.
2. `homography`: maps the 4 calibration points exactly; round-trips with the inverse; rejects degenerate quads.
3. `asciiTab`: parses a real classtab snippet (multi-digit frets, muted, junk lines).
4. `chordMatch`: open G (`300023`) gets the index's fingering, not the impossible
   one-finger-per-fret result (3-2-3); an E-shape barre at fret 5 is matched via the movable tier; a
   voicing missing one string is matched via the near tier.
5. `fingering`: chord beats are anchors; greedy respects them; `totalCost` is consistent.
6. `server`: POST /api/songs rejects oversize / bad format (repository layer mocked, no DB in CI).

GitHub Actions on every push: install → lint → test (web + server) → build web. The final
commit must be green.

---

## 9. Ownership

The MVP is built by an AI agent from this spec. My required "substantial modification" happens
on top of the working MVP and doesn't block it.

**Manual upgrade: greedy → dynamic-programming positions** (`core/fingering.ts`)
- Problem: greedy picks each hand position by looking only at the current beat, so on runs it
  inches the hand up the neck with many small shifts, where a player would make one deliberate shift.
- My change: `dpPositions: PositionStrategy`, Viterbi-style.
  - State = hand position p per beat; states where the beat's notes don't fit are pruned.
  - **Anchored beats** (file fingering / chord matches) only allow their fixed p.
  - `best[t][p] = min_q ( best[t−1][q] + positionCost(q, p, beat_t) )`, then backtrack.
  - Falls back to greedy if no feasible path. Becomes the default strategy.
- My tests: (1) a scale run where DP's `totalCost` < greedy's; (2) property test: DP total ≤ greedy
  total on random beat sequences; (3) anchors are always respected.
- Evidence: the AI greedy commit, then my own commits; before/after in the README + prompt log.
- Framing: "optimal under a stated cost model, with known limitations" (slides/legato, arpeggiated
  chords, hand size). This is the classic optimum-path approach from the fingering literature
  (Sayegh 1989; later HMM/Viterbi work). The tab already fixes string and fret, so only position
  and finger are decided.

**AI-generated, reviewed by me (documented in prompt log):** everything else. I can explain how
each piece fits into the architecture.

### 9b. Deliverables the agent must NOT write

- **README.md** is written by me. The agent may draft technical setup notes, but those go at the
  bottom under a heading clearly labeled as AI-generated documentation.
- **REFLECTION.md** is written by me with no AI help at all (no outlining or editing either).
- **prompt_log.md** is kept by me: tools/models used, which tool did what, which code I wrote or
  modified, and important prompts **verbatim** (including this brainstorm/spec session).
- **REVIEW.md** is written by me after the agent build: what I checked, what was wrong, what I changed.
- Several commits across the project period, pushed regularly. Agent work is committed in
  logical chunks, not one giant commit.

---

## 10. Plan

| When | Milestone |
|---|---|
| **Mon night** | Spike (~45 min): hardcoded corners → dot on the 5th fret stays usable while playing; MediaPipe fingertips land on a fretting hand. Repo + first commits. |
| **Tue** | Calibration UI + homography + fretboard overlay · alphaTab loads a GP file, overlay follows the cursor · MediaPipe finger lines (or fallback) · core tests + CI green · Vercel deploy |
| **Tue night** | Backend + Neon + Render deploy · chord_shapes seed + `/api/chord-shapes` · chordMatch + fingering pipeline (greedy) · upload / my songs · offline states |
| **Wed AM (me, ~1–1.5 h)** | Manual DP positions upgrade + tests (§9) |
| **Wed** | ASCII parser + bundled classtab songs · step / arrival mode · loop + speed · demo clip + demo mode · error-state pass · **(me)** README, REVIEW.md, finish prompt log, REFLECTION · demo video · portfolio link · Google form |
| **Stretch** | LLM fallback for unmatched voicings · rectified fretboard view (OpenCV.js/WebGL warp) · mic pitch detection for single notes · progress chart |

**Spike kill criteria:** if the overlay can't be made usable from a normal sitting position, or
fingertips are garbage on a fretting hand → keep the dots, move the lines to stretch, and
promote the rectified view to core.
