// Fretboard geometry in physical plane coordinates, normalized by scale length L (SPEC §4.3).
// x runs along the neck (nut = 0, 12th fret = 0.5). y runs across the neck:
// +w/2 is the low-E edge, −w/2 the high-E edge.
import type { Pt, StringNum } from './types';
import { applyHomography, computeHomography, type Mat3 } from './homography';

export type GuitarPreset = 'electric' | 'acoustic' | 'classical';

export type FretboardGeometry = {
  preset: GuitarPreset;
  /** Neck width at the nut, normalized by scale length. */
  nutWidth: number;
  /** Neck width at the 12th fret, normalized by scale length. */
  twelfthWidth: number;
  /** Fraction of the width between each outer string and its edge. */
  edgeInset: number;
};

const PRESETS: Record<GuitarPreset, { nutMm: number; twelfthMm: number; scaleMm: number }> = {
  electric: { nutMm: 43, twelfthMm: 52, scaleMm: 648 },
  acoustic: { nutMm: 44, twelfthMm: 54, scaleMm: 645 },
  classical: { nutMm: 52, twelfthMm: 62, scaleMm: 650 },
};

export function makeGeometry(preset: GuitarPreset = 'electric'): FretboardGeometry {
  const p = PRESETS[preset];
  return {
    preset,
    nutWidth: p.nutMm / p.scaleMm,
    twelfthWidth: p.twelfthMm / p.scaleMm,
    edgeInset: 0.08,
  };
}

/** Distance of fret n from the nut, as a fraction of the scale length. */
export function fretX(n: number): number {
  return 1 - Math.pow(2, -n / 12);
}

/** Neck width at x; grows linearly from the nut to the 12th fret (extrapolated beyond). */
export function widthAt(g: FretboardGeometry, x: number): number {
  return g.nutWidth + (g.twelfthWidth - g.nutWidth) * (x / 0.5);
}

/** y of string s (1 = high E at the −y edge, 6 = low E at the +y edge) at position x. */
export function stringY(g: FretboardGeometry, s: number, x: number): number {
  const w = widthAt(g, x);
  const t = (s - 1) / 5; // 0 for high E, 1 for low E
  return -w / 2 + w * (g.edgeInset + (1 - 2 * g.edgeInset) * t);
}

/** Where a finger presses fret n: between fret n−1 and n, ~70% of the way toward fret n. */
export function pressX(n: number): number {
  if (n <= 0) return OPEN_X;
  const a = fretX(n - 1);
  const b = fretX(n);
  return a + 0.7 * (b - a);
}

/** Just behind the nut: open-string rings and muted crosses. */
export const OPEN_X = -0.014;
export const MUTE_X = -0.03;

export function pressPoint(g: FretboardGeometry, s: StringNum | number, fret: number): Pt {
  const x = pressX(fret);
  return { x, y: stringY(g, s, x) };
}

/**
 * The back of fret n's space on string s, just ahead of fret n−1. A finger anywhere from here
 * to the press point still frets the note; crowded shapes (A, D) push some fingers back here.
 */
export function backPoint(g: FretboardGeometry, s: StringNum | number, fret: number): Pt {
  const a = fretX(fret - 1);
  const x = a + 0.15 * (fretX(fret) - a);
  return { x, y: stringY(g, s, x) };
}

/**
 * Calibration corners in plane coordinates, in tap order:
 * nut low-E edge, nut high-E edge, 12th low-E edge, 12th high-E edge.
 */
export function calibrationCorners(g: FretboardGeometry): [Pt, Pt, Pt, Pt] {
  return [
    { x: 0, y: g.nutWidth / 2 },
    { x: 0, y: -g.nutWidth / 2 },
    { x: 0.5, y: g.twelfthWidth / 2 },
    { x: 0.5, y: -g.twelfthWidth / 2 },
  ];
}

/** Tap order → cyclic order around the quad (nutLow, nutHigh, 12High, 12Low). */
export function toCyclic<T>(taps: readonly [T, T, T, T] | readonly T[]): [T, T, T, T] {
  return [taps[0], taps[1], taps[3], taps[2]];
}

/** H mapping fretboard plane → screen, from 4 taps in tap order. */
export function homographyFromTaps(g: FretboardGeometry, taps: readonly Pt[]): Mat3 {
  return computeHomography(toCyclic(calibrationCorners(g)), toCyclic(taps));
}

export type Segment = { a: Pt; b: Pt; kind: 'nut' | 'fret' | 'string' | 'marker' };

/** Screen-space line segments for fret lines and strings, for calibration confirmation. */
export function fretboardLines(g: FretboardGeometry, H: Mat3, maxFret = 12): Segment[] {
  const segs: Segment[] = [];
  const P = (p: Pt) => applyHomography(H, p);
  for (let n = 0; n <= maxFret; n++) {
    const x = fretX(n);
    const w = widthAt(g, x);
    segs.push({ a: P({ x, y: -w / 2 }), b: P({ x, y: w / 2 }), kind: n === 0 ? 'nut' : 'fret' });
  }
  const xEnd = fretX(maxFret);
  for (let s = 1; s <= 6; s++) {
    segs.push({ a: P({ x: 0, y: stringY(g, s, 0) }), b: P({ x: xEnd, y: stringY(g, s, xEnd) }), kind: 'string' });
  }
  return segs;
}

/** Inlay positions (single dots) used to sanity-check a calibration by eye. */
/** Highest fret drawn or tracked: a 22-fret neck, so solos up the neck stay on screen. */
export const MAX_FRET = 22;

export const INLAY_FRETS = [3, 5, 7, 9, 12, 15, 17, 19, 21];

export function inlayPoint(fret: number): Pt {
  return { x: (fretX(fret - 1) + fretX(fret)) / 2, y: 0 };
}

/** Outline of the neck between frets a and b (plane coords, cyclic order), widened by `pad`. */
export function neckQuad(g: FretboardGeometry, fromX: number, toX: number, pad = 1): Pt[] {
  const w0 = (widthAt(g, fromX) / 2) * pad;
  const w1 = (widthAt(g, toX) / 2) * pad;
  return [
    { x: fromX, y: w0 },
    { x: fromX, y: -w0 },
    { x: toX, y: -w1 },
    { x: toX, y: w1 },
  ];
}
