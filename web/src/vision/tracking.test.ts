import { describe, expect, it } from 'vitest';
import type { Pt } from '../core/types';
import { fitHomography, ransacHomography, applyHomography, scaleHomography, invertHomography, type Mat3 } from '../core/homography';
import { fretX, homographyFromTaps, INLAY_FRETS, inlayPoint, makeGeometry, neckQuad, stringY, widthAt } from '../core/fretboard';
import { buildPyramid, goodFeatures, trackPoints, type Gray } from './opticalFlow';
import { FretboardTracker, grownHull } from './fretboardTracker';

const W = 640;
const H = 360;
const g = makeGeometry('acoustic');

/** Deterministic PRNG so RANSAC and test data are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function neckValue(X: number, Y: number): number | null {
  if (X < -0.08 || X > fretX(17)) return null;
  const hw = widthAt(g, X) / 2;
  if (Math.abs(Y) > hw) return null;
  if (X < 0) return 55;
  if (X < 0.004) return 230;
  const n = Math.round(-12 * Math.log2(1 - X));
  if (n >= 1 && Math.abs(X - fretX(n)) < 0.0022) return 200;
  for (const f of INLAY_FRETS) {
    const c = inlayPoint(f);
    if (Math.hypot(X - c.x, Y - c.y) < 0.0065) return 225;
  }
  const t = (((Y + hw) / (2 * hw) - g.edgeInset) / (1 - 2 * g.edgeInset)) * 5;
  const s = Math.round(t);
  if (s >= 0 && s <= 5 && Math.abs(Y - stringY(g, s + 1, X)) < 0.0009 + 0.00025 * s) return 175;
  return 85 + 8 * Math.sin(X * 900 + Y * 40);
}

type Blob = { x: number; y: number; r: number };

/** Fretboard at the pose given by `taps` (normalized), over a static textured background. */
function render(taps: Pt[], blob?: Blob): Gray {
  const inv = invertHomography(scaleHomography(homographyFromTaps(g, taps), W, H));
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (const [sx, sy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const px = x + sx;
        const py = y + sy;
        if (blob && (px - blob.x) ** 2 + (py - blob.y) ** 2 < blob.r * blob.r) {
          acc += 150 + 40 * Math.sin(px / 3) * Math.cos(py / 4); // a textured "hand"
          continue;
        }
        const p = applyHomography(inv, { x: px, y: py });
        const v = neckValue(p.x, p.y);
        acc += v ?? 35 + (Math.sin(px / 9) * Math.sin(py / 11) > 0.5 ? 50 : 0);
      }
      data[y * W + x] = acc / 4;
    }
  }
  return { w: W, h: H, data };
}

const BASE: Pt[] = [
  { x: 0.06, y: 0.64 },
  { x: 0.075, y: 0.4 },
  { x: 0.93, y: 0.7 },
  { x: 0.915, y: 0.33 },
];

/** BASE moved by a similarity transform about the image center (normalized coords). */
function pose(theta: number, tx: number, ty: number, s: number): Pt[] {
  const c = Math.cos(theta);
  const si = Math.sin(theta);
  return BASE.map((p) => {
    const x = (p.x - 0.5) * W;
    const y = (p.y - 0.5) * H;
    return { x: (s * (c * x - si * y) + tx * W) / W + 0.5, y: (s * (si * x + c * y) + ty * H) / H + 0.5 };
  });
}

const region = (taps: Pt[]) => neckQuad(g, -0.06, fretX(14), 0.92).map((p) => applyHomography(homographyFromTaps(g, taps), p));
const tapErrPx = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot((p.x - b[i].x) * W, (p.y - b[i].y) * H)));

describe('robust homography', () => {
  const Htrue: Mat3 = [1.1, 0.05, 12, -0.03, 0.95, -7, 0.0004, -0.0002, 1];
  const rng = mulberry32(7);
  const src = Array.from({ length: 60 }, () => ({ x: rng() * 600, y: rng() * 340 }));
  const dst = src.map((p) => applyHomography(Htrue, p));

  it('least-squares fit recovers an exact homography from many points', () => {
    const Hf = fitHomography(src, dst);
    for (const p of src.slice(0, 10)) {
      const a = applyHomography(Hf, p);
      const b = applyHomography(Htrue, p);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
    }
  });

  it('RANSAC ignores 35% gross outliers', () => {
    const noisy = dst.map((p, i) => (i % 3 === 0 ? { x: rng() * 600, y: rng() * 340 } : { x: p.x + (rng() - 0.5) * 0.4, y: p.y + (rng() - 0.5) * 0.4 }));
    const r = ransacHomography(src, noisy, { threshold: 1.5, rng: mulberry32(3) })!;
    expect(r).not.toBeNull();
    expect(r.count).toBeGreaterThanOrEqual(38);
    const a = applyHomography(r.H, { x: 300, y: 170 });
    const b = applyHomography(Htrue, { x: 300, y: 170 });
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.5);
  });
});

describe('optical flow', { timeout: 30_000 }, () => {
  const img0 = render(BASE);
  const pyr0 = buildPyramid(img0, 4);

  it('finds corners on the neck and none outside the region', () => {
    const quad = region(BASE).map((p) => ({ x: p.x * W, y: p.y * H }));
    const pts = goodFeatures(pyr0[0], { maxCorners: 100, accept: (x, y) => x > 300 && x < 400 && y > quad[1].y - 40 && y < quad[0].y + 40 });
    expect(pts.length).toBeGreaterThan(15);
    expect(pts.every((p) => p.x > 300 && p.x < 400)).toBe(true);
  });

  it('tracks a 3 px and a 25 px move to sub-pixel accuracy', () => {
    for (const [dx, dy] of [[3.3, -2.1], [25, 9]]) {
      const moved = BASE.map((p) => ({ x: p.x + dx / W, y: p.y + dy / H }));
      const pyr1 = buildPyramid(render(moved), 4);
      // Points on the neck move with it (the background is static, so pick only neck points).
      const pts = goodFeatures(pyr0[0], { maxCorners: 40, accept: (x, y) => x > 250 && x < 450 && y > 150 && y < 230 });
      const r = trackPoints(pyr0, pyr1, pts);
      const errs = pts.map((p, i) => (r.ok[i] ? Math.hypot(r.pts[i].x - p.x - dx, r.pts[i].y - p.y - dy) : Infinity)).sort((a, b) => a - b);
      expect(errs[Math.floor(errs.length / 2)]).toBeLessThan(0.3);
    }
  });
});

describe('FretboardTracker', { timeout: 60_000 }, () => {
  it('follows the neck through rotation, translation and scale', () => {
    const tracker = new FretboardTracker({}, mulberry32(11));
    tracker.reset(render(BASE), BASE, region(BASE));
    let worst = 0;
    const N = 24;
    for (let k = 1; k <= N; k++) {
      const t = k / N;
      const truth = pose(0.07 * t, 0.06 * t, -0.05 * t, 1 - 0.08 * t);
      const r = tracker.update(render(truth));
      expect(r.status).toBe('tracking');
      worst = Math.max(worst, tapErrPx(r.taps, truth));
    }
    expect(worst).toBeLessThan(3);
  });

  it('keeps up with fast moves (≈8 px per frame)', () => {
    const tracker = new FretboardTracker({}, mulberry32(5));
    tracker.reset(render(BASE), BASE, region(BASE));
    for (let k = 1; k <= 8; k++) {
      const last = pose(0, (8 * k) / W, (-4 * k) / H, 1);
      const r = tracker.update(render(last));
      expect(r.status).toBe('tracking');
      expect(tapErrPx(r.taps, last)).toBeLessThan(3);
    }
  });

  it('ignores a hand moving across the neck when it is masked out', () => {
    const tracker = new FretboardTracker({}, mulberry32(9));
    tracker.reset(render(BASE), BASE, region(BASE));
    for (let k = 1; k <= 10; k++) {
      const truth = pose(0.004 * k, 0.003 * k, 0, 1);
      const blob = { x: 200 + 12 * k, y: 180 - 4 * k, r: 45 };
      const hull = grownHull(
        Array.from({ length: 12 }, (_, i) => ({ x: (blob.x + blob.r * Math.cos(i / 2)) / W, y: (blob.y + blob.r * Math.sin(i / 2)) / H })),
        1.15,
      );
      const r = tracker.update(render(truth, blob), [hull]);
      expect(r.status).toBe('tracking');
      expect(tapErrPx(r.taps, truth)).toBeLessThan(3);
    }
  });

  it('reports lost when the neck disappears and re-finds it when it comes back', () => {
    const tracker = new FretboardTracker({}, mulberry32(2));
    tracker.reset(render(BASE), BASE, region(BASE));
    const near = pose(0.01, 0.01, 0.01, 1);
    expect(tracker.update(render(near)).status).toBe('tracking');
    const blank: Gray = { w: W, h: H, data: new Float32Array(W * H).fill(40) };
    let r = tracker.update(blank);
    for (let k = 0; k < 8; k++) r = tracker.update(blank);
    expect(r.status).toBe('lost');
    const back = pose(0.015, 0.02, 0.005, 1);
    r = tracker.update(render(back));
    expect(r.status).toBe('tracking');
    expect(tapErrPx(r.taps, back)).toBeLessThan(3);
  });
});
