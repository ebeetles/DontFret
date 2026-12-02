// Fingered beat + fretboard geometry + H → screen-space draw instructions (SPEC §4.8).
import type { Beat, Finger, Pt } from './types';
import { MUTE_X, OPEN_X, backPoint, fretX, pressPoint, stringY, widthAt, type FretboardGeometry } from './fretboard';
import { applyHomography, type Mat3 } from './homography';

export const FINGER_COLORS: Record<Finger, string> = {
  1: '#3b82f6', // blue
  2: '#22c55e', // green
  3: '#f97316', // orange
  4: '#a855f7', // purple
};
export const UNFINGERED_COLOR = '#e5e7eb';

export type Dot = { p: Pt; finger?: Finger; color: string; label: string; string: number; fret: number; offscreen: boolean };
export type BarreBar = { a: Pt; b: Pt; finger: Finger; color: string; thickness: number };
export type Marker = { p: Pt; string: number };
export type Ghost = { p: Pt; color: string; opacity: number; finger?: Finger };
export type EdgeIndicator = { p: Pt; angle: number; fret: number };

export type OverlayModel = {
  dots: Dot[];
  barre?: BarreBar;
  opens: Marker[];
  mutes: Marker[];
  /** Where each finger needs to go for this beat (barre finger → the bar's midpoint). */
  targets: Map<Finger, Pt>;
  /** Where each finger may land and still count: back of its fret → its dot (barre → the whole bar). */
  zones: Map<Finger, [Pt, Pt]>;
  ghosts: Ghost[];
  chordLabel?: { p: Pt; text: string };
  edges: EdgeIndicator[];
  /** On-screen width of the fret space around this beat's notes (for arrival tolerance). */
  fretWidthPx: number;
  /** Dot radius scaled to the fretboard size on screen. */
  dotRadius: number;
};

export type Viewport = { width: number; height: number; margin?: number };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** On-screen distance between fret n−1 and n along string s. */
export function fretWidthOnScreen(g: FretboardGeometry, H: Mat3, fret: number, s = 3.5): number {
  const n = Math.max(1, fret);
  const x0 = fretX(n - 1);
  const x1 = fretX(n);
  return dist(applyHomography(H, { x: x0, y: stringY(g, s, x0) }), applyHomography(H, { x: x1, y: stringY(g, s, x1) }));
}

/** On-screen distance between two adjacent strings near fret n. */
function stringGapOnScreen(g: FretboardGeometry, H: Mat3, fret: number): number {
  const x = fretX(Math.max(1, fret));
  return dist(applyHomography(H, { x, y: stringY(g, 1, x) }), applyHomography(H, { x, y: stringY(g, 6, x) })) / 5;
}

function clampToViewport(p: Pt, vp?: Viewport): { p: Pt; offscreen: boolean; angle: number } {
  if (!vp) return { p, offscreen: false, angle: 0 };
  const m = vp.margin ?? 12;
  const inside = p.x >= 0 && p.y >= 0 && p.x <= vp.width && p.y <= vp.height && Number.isFinite(p.x + p.y);
  if (inside) return { p, offscreen: false, angle: 0 };
  const cx = vp.width / 2;
  const cy = vp.height / 2;
  const x = Number.isFinite(p.x) ? p.x : cx;
  const y = Number.isFinite(p.y) ? p.y : cy;
  return {
    p: { x: Math.min(vp.width - m, Math.max(m, x)), y: Math.min(vp.height - m, Math.max(m, y)) },
    offscreen: true,
    angle: Math.atan2(y - cy, x - cx),
  };
}

export type OverlayOptions = { nextBeats?: Beat[]; viewport?: Viewport };

export function buildOverlay(beat: Beat | undefined, g: FretboardGeometry, H: Mat3, opts: OverlayOptions = {}): OverlayModel {
  const P = (p: Pt) => applyHomography(H, p);
  const model: OverlayModel = {
    dots: [],
    opens: [],
    mutes: [],
    targets: new Map(),
    zones: new Map(),
    ghosts: [],
    edges: [],
    fretWidthPx: 0,
    dotRadius: 8,
  };
  const frets = (beat?.notes ?? []).filter((n) => n.fret !== null && n.fret > 0).map((n) => n.fret!);
  const refFret = frets.length ? Math.round(frets.reduce((a, b) => a + b, 0) / frets.length) : 3;
  model.fretWidthPx = fretWidthOnScreen(g, H, refFret);
  model.dotRadius = Math.max(5, Math.min(22, stringGapOnScreen(g, H, refFret) * 0.42));
  if (!beat) return model;

  const barre = beat.barre;
  for (const n of beat.notes) {
    if (n.fret === null) {
      model.mutes.push({ p: P({ x: MUTE_X, y: stringY(g, n.string, MUTE_X) }), string: n.string });
      continue;
    }
    if (n.fret === 0) {
      model.opens.push({ p: P({ x: OPEN_X, y: stringY(g, n.string, OPEN_X) }), string: n.string });
      continue;
    }
    // Notes covered by the barre are drawn by the bar itself.
    if (barre && n.fret === barre.fret && n.finger === barre.finger && n.string >= barre.fromString && n.string <= barre.toString) continue;
    const c = clampToViewport(P(pressPoint(g, n.string, n.fret)), opts.viewport);
    model.dots.push({
      p: c.p,
      finger: n.finger,
      color: n.finger ? FINGER_COLORS[n.finger] : UNFINGERED_COLOR,
      label: n.finger ? String(n.finger) : '',
      string: n.string,
      fret: n.fret,
      offscreen: c.offscreen,
    });
    if (c.offscreen) model.edges.push({ p: c.p, angle: c.angle, fret: n.fret });
    if (n.finger && !model.targets.has(n.finger)) {
      model.targets.set(n.finger, c.p);
      model.zones.set(n.finger, [P(backPoint(g, n.string, n.fret)), c.p]);
    }
  }

  if (barre) {
    const a = P(pressPoint(g, barre.fromString, barre.fret));
    const b = P(pressPoint(g, barre.toString, barre.fret));
    model.barre = { a, b, finger: barre.finger, color: FINGER_COLORS[barre.finger], thickness: model.dotRadius * 1.5 };
    model.targets.set(barre.finger, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    model.zones.set(barre.finger, [a, b]);
  }

  if (beat.chordName) {
    // Just outside the high-E edge near the first frets, so it never covers a dot.
    const x = fretX(1.5);
    const w = widthAt(g, x);
    model.chordLabel = { p: P({ x, y: -w / 2 - w * 0.45 }), text: beat.chordName };
  }

  (opts.nextBeats ?? []).slice(0, 2).forEach((nb, i) => {
    const opacity = i === 0 ? 0.35 : 0.18;
    for (const n of nb.notes) {
      if (n.fret === null || n.fret <= 0) continue;
      const c = clampToViewport(P(pressPoint(g, n.string, n.fret)), opts.viewport);
      if (c.offscreen) continue;
      model.ghosts.push({ p: c.p, color: n.finger ? FINGER_COLORS[n.finger] : UNFINGERED_COLOR, opacity, finger: n.finger });
    }
  });

  return model;
}
