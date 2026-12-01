// Live fretboard tracking: after calibration, follow the neck as the guitar moves so the
// overlay stays on the strings without holding still.
//
// At calibration (the keyframe) we pick corner features on the neck. Each frame they are
// followed with pyramidal Lucas–Kanade (forward–backward checked), and a RANSAC homography
// M maps keyframe → current frame. The calibration taps move with M. Hands are masked out
// so a moving hand can't drag the estimate. Correspondences always go back to the keyframe,
// so errors don't compound frame over frame. When too few points survive for a few frames
// the tracker reports "lost" and keeps trying to re-find the keyframe features near the
// last good pose.
import type { Pt } from '../core/types';
import { applyHomography, invertHomography, isValidQuad, ransacHomography, type Mat3 } from '../core/homography';
import { toCyclic } from '../core/fretboard';
import { pointInConvexPolygon } from './handSelect';
import { buildPyramid, goodFeatures, trackPoints, type Gray, type Pyramid } from './opticalFlow';

export type TrackStatus = 'tracking' | 'lost';

export type TrackResult = {
  /** Calibration taps for this frame, normalized video coords (tap order). */
  taps: Pt[];
  status: TrackStatus;
  /** Points that agreed with this frame's homography. */
  inliers: number;
};

export type TrackerOptions = {
  levels: number;
  maxPoints: number;
  minInliers: number;
  /** RANSAC inlier threshold, px at tracking resolution. */
  threshold: number;
  /** Forward–backward error limit, px. */
  fbLimit: number;
  /** Consecutive failed frames before reporting lost. */
  lostAfter: number;
};

const DEFAULTS: TrackerOptions = { levels: 4, maxPoints: 140, minInliers: 14, threshold: 2.5, fbLimit: 1, lostAfter: 6 };
const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const quadArea = (q: readonly Pt[]) =>
  Math.abs(q.reduce((s, p, i) => {
    const n = q[(i + 1) % q.length];
    return s + p.x * n.y - n.x * p.y;
  }, 0)) / 2;

export class FretboardTracker {
  private opts: TrackerOptions;
  private w = 0;
  private h = 0;
  private keyPyr: Pyramid = [];
  /** Features found in the keyframe (px); used to re-find the neck after losing it. */
  private keyFeatures: Pt[] = [];
  private keyTaps: Pt[] = [];
  private keyArea = 1;
  /** Trackable region in keyframe px (convex polygon). */
  private region: Pt[] = [];
  /** Live correspondences: keyframe px ↔ current px. */
  private keyPts: Pt[] = [];
  private curPts: Pt[] = [];
  private prevPyr: Pyramid = [];
  private M: Mat3 = IDENTITY;
  private fails = 0;
  private frames = 0;
  private status: TrackStatus = 'tracking';
  private rng: () => number;

  constructor(opts: Partial<TrackerOptions> = {}, rng: () => number = Math.random) {
    this.opts = { ...DEFAULTS, ...opts };
    this.rng = rng;
  }

  get ready(): boolean {
    return this.keyPyr.length > 0;
  }

  /**
   * Starts tracking from this frame. `taps` and `region` are normalized video coords;
   * `exclude` are polygons (normalized) to keep features out of, e.g. hands.
   */
  reset(frame: Gray, taps: readonly Pt[], region: readonly Pt[], exclude: readonly Pt[][] = []): TrackResult {
    this.w = frame.w;
    this.h = frame.h;
    this.keyPyr = buildPyramid(frame, this.opts.levels);
    this.prevPyr = this.keyPyr;
    this.keyTaps = taps.map((p) => this.toPx(p));
    this.keyArea = quadArea(toCyclic(this.keyTaps));
    this.region = region.map((p) => this.toPx(p));
    this.M = IDENTITY;
    this.fails = 0;
    this.frames = 0;
    this.status = 'tracking';
    this.keyFeatures = this.detect(this.keyPyr, this.region, exclude, [], this.opts.maxPoints);
    this.keyPts = [...this.keyFeatures];
    this.curPts = [...this.keyFeatures];
    return { taps: [...taps], status: 'tracking', inliers: this.keyPts.length };
  }

  update(frame: Gray, exclude: readonly Pt[][] = []): TrackResult {
    if (!this.ready) throw new Error('FretboardTracker.update before reset');
    const pyr = buildPyramid(frame, this.opts.levels);
    const ex = exclude.map((poly) => poly.map((p) => this.toPx(p)));
    this.frames++;

    const found = this.status === 'tracking' && this.curPts.length >= this.opts.minInliers
      ? this.follow(pyr, ex)
      : this.refind(pyr, ex);

    if (found) {
      this.M = found.M;
      this.keyPts = found.key;
      this.curPts = found.cur;
      this.prevPyr = pyr;
      this.fails = 0;
      this.status = 'tracking';
      if (this.curPts.length < this.opts.maxPoints * 0.7 || this.frames % 20 === 0) this.replenish(pyr, exclude);
    } else {
      // Keep the last good frame as the reference so a single blurry frame doesn't break the chain.
      this.fails++;
      if (this.fails >= this.opts.lostAfter) this.status = 'lost';
    }
    return { taps: this.currentTaps(), status: this.status, inliers: found ? found.cur.length : 0 };
  }

  /** Frame-to-frame flow from the last good frame. */
  private follow(pyr: Pyramid, ex: Pt[][]): { M: Mat3; key: Pt[]; cur: Pt[] } | null {
    const fwd = trackPoints(this.prevPyr, pyr, this.curPts);
    const back = trackPoints(pyr, this.prevPyr, fwd.pts, this.curPts);
    const key: Pt[] = [];
    const cur: Pt[] = [];
    for (let i = 0; i < this.curPts.length; i++) {
      if (!fwd.ok[i] || !back.ok[i]) continue;
      const fb = Math.hypot(back.pts[i].x - this.curPts[i].x, back.pts[i].y - this.curPts[i].y);
      if (fb > this.opts.fbLimit) continue;
      if (ex.some((poly) => pointInConvexPolygon(fwd.pts[i], poly))) continue;
      key.push(this.keyPts[i]);
      cur.push(fwd.pts[i]);
    }
    return this.fit(key, cur);
  }

  /** Re-find the keyframe features, starting from where the last good pose puts them. */
  private refind(pyr: Pyramid, ex: Pt[][]): { M: Mat3; key: Pt[]; cur: Pt[] } | null {
    const guesses = this.keyFeatures.map((p) => applyHomography(this.M, p));
    const fwd = trackPoints(this.keyPyr, pyr, this.keyFeatures, guesses);
    const back = trackPoints(pyr, this.keyPyr, fwd.pts, this.keyFeatures);
    const key: Pt[] = [];
    const cur: Pt[] = [];
    for (let i = 0; i < this.keyFeatures.length; i++) {
      if (!fwd.ok[i] || !back.ok[i]) continue;
      const fb = Math.hypot(back.pts[i].x - this.keyFeatures[i].x, back.pts[i].y - this.keyFeatures[i].y);
      if (fb > this.opts.fbLimit * 1.5) continue;
      if (ex.some((poly) => pointInConvexPolygon(fwd.pts[i], poly))) continue;
      key.push(this.keyFeatures[i]);
      cur.push(fwd.pts[i]);
    }
    // Re-acquiring needs more agreement than staying locked.
    const r = this.fit(key, cur);
    return r && r.cur.length >= this.opts.minInliers * 1.5 ? r : null;
  }

  private fit(key: Pt[], cur: Pt[]): { M: Mat3; key: Pt[]; cur: Pt[] } | null {
    if (cur.length < this.opts.minInliers) return null;
    const r = ransacHomography(key, cur, { threshold: this.opts.threshold, rng: this.rng, maxIterations: 200 });
    if (!r || r.count < this.opts.minInliers || r.count < cur.length * 0.4) return null;
    // The tracked fretboard must still be a plausible quad.
    const q = toCyclic(this.keyTaps.map((p) => applyHomography(r.H, p)));
    if (!isValidQuad(q)) return null;
    const ratio = quadArea(q) / this.keyArea;
    if (!(ratio > 0.2 && ratio < 5)) return null;
    return { M: r.H, key: key.filter((_, i) => r.inliers[i]), cur: cur.filter((_, i) => r.inliers[i]) };
  }

  /** Top up with new corners inside the tracked region; their keyframe position comes from M⁻¹. */
  private replenish(pyr: Pyramid, exclude: readonly Pt[][]): void {
    let inv: Mat3;
    try {
      inv = invertHomography(this.M);
    } catch {
      return;
    }
    const regionNow = this.region.map((p) => applyHomography(this.M, p));
    const fresh = this.detect(pyr, regionNow, exclude, this.curPts, this.opts.maxPoints - this.curPts.length);
    for (const p of fresh) {
      this.curPts.push(p);
      this.keyPts.push(applyHomography(inv, p));
    }
  }

  private detect(pyr: Pyramid, region: Pt[], exclude: readonly Pt[][], avoid: Pt[], max: number): Pt[] {
    if (max <= 0 || !isValidQuad(region.length === 4 ? region : [])) return [];
    const ex = exclude.map((poly) => poly.map((p) => this.toPx(p)));
    const xs = region.map((p) => p.x);
    const ys = region.map((p) => p.y);
    return goodFeatures(pyr[0], {
      maxCorners: max,
      quality: 0.03,
      minDistance: Math.max(5, Math.round(this.w / 110)),
      bbox: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
      accept: (x, y) => pointInConvexPolygon({ x, y }, region) && !ex.some((poly) => pointInConvexPolygon({ x, y }, poly)),
      avoid,
    });
  }

  private currentTaps(): Pt[] {
    return this.keyTaps.map((p) => {
      const q = applyHomography(this.M, p);
      return { x: q.x / this.w, y: q.y / this.h };
    });
  }

  private toPx(p: Pt): Pt {
    return { x: p.x * this.w, y: p.y * this.h };
  }
}

/** Convex hull (monotone chain) of a point set, grown by `grow` around its centroid. */
export function grownHull(pts: readonly Pt[], grow = 1.2): Pt[] {
  if (pts.length < 3) return [];
  const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of s) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = s.length - 1; i >= 0; i--) {
    const p = s[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  const cx = hull.reduce((a, p) => a + p.x, 0) / hull.length;
  const cy = hull.reduce((a, p) => a + p.y, 0) / hull.length;
  return hull.map((p) => ({ x: cx + (p.x - cx) * grow, y: cy + (p.y - cy) * grow }));
}
