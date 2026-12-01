// Sparse optical flow on grayscale frames, in plain TypeScript (no OpenCV download):
// image pyramids, Shi–Tomasi corners and pyramidal Lucas–Kanade (Bouguet's formulation).
// All coordinates are pixels of the level-0 image.
import type { Pt } from '../core/types';

export type Gray = { w: number; h: number; data: Float32Array };
export type Level = { img: Gray; gx: Float32Array; gy: Float32Array };
export type Pyramid = Level[];

/** RGBA bytes (canvas ImageData) → luminance 0..255. */
export function grayFromRGBA(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Gray {
  const data = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return { w, h, data };
}

/** Scharr gradients (borders left at 0). */
function gradients(img: Gray): { gx: Float32Array; gy: Float32Array } {
  const { w, h, data: d } = img;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = (3 * (d[i - w + 1] - d[i - w - 1]) + 10 * (d[i + 1] - d[i - 1]) + 3 * (d[i + w + 1] - d[i + w - 1])) / 32;
      gy[i] = (3 * (d[i + w - 1] - d[i - w - 1]) + 10 * (d[i + w] - d[i - w]) + 3 * (d[i + w + 1] - d[i - w + 1])) / 32;
    }
  }
  return { gx, gy };
}

/** 5-tap binomial blur, then drop every other row and column. */
function pyrDown(img: Gray): Gray {
  const { w, h, data: d } = img;
  const tmp = new Float32Array(w * h);
  const clampX = (x: number) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  const clampY = (y: number) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      tmp[r + x] =
        (d[r + clampX(x - 2)] + 4 * d[r + clampX(x - 1)] + 6 * d[r + x] + 4 * d[r + clampX(x + 1)] + d[r + clampX(x + 2)]) / 16;
    }
  }
  const w2 = w >> 1;
  const h2 = h >> 1;
  const out = new Float32Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    const sy = y * 2;
    for (let x = 0; x < w2; x++) {
      const sx = x * 2;
      out[y * w2 + x] =
        (tmp[clampY(sy - 2) * w + sx] +
          4 * tmp[clampY(sy - 1) * w + sx] +
          6 * tmp[sy * w + sx] +
          4 * tmp[clampY(sy + 1) * w + sx] +
          tmp[clampY(sy + 2) * w + sx]) /
        16;
    }
  }
  return { w: w2, h: h2, data: out };
}

export function buildPyramid(img: Gray, levels: number): Pyramid {
  const pyr: Pyramid = [];
  let cur = img;
  for (let l = 0; l < levels; l++) {
    pyr.push({ img: cur, ...gradients(cur) });
    if (cur.w < 40 || cur.h < 40) break;
    cur = pyrDown(cur);
  }
  return pyr;
}

/** Bilinear sample; caller keeps (x, y) inside [0, w−2] × [0, h−2]. */
function sample(d: Float32Array, w: number, x: number, y: number): number {
  const x0 = x | 0;
  const y0 = y | 0;
  const ax = x - x0;
  const ay = y - y0;
  const i = y0 * w + x0;
  return (d[i] * (1 - ax) + d[i + 1] * ax) * (1 - ay) + (d[i + w] * (1 - ax) + d[i + w + 1] * ax) * ay;
}

export type FeatureOptions = {
  maxCorners: number;
  /** Corners weaker than quality × the strongest one are dropped. */
  quality?: number;
  minDistance?: number;
  /** Where corners may be found (level-0 px). */
  accept?: (x: number, y: number) => boolean;
  /** Search window (level-0 px); defaults to the whole image. */
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  /** Existing points: new corners keep minDistance from them too. */
  avoid?: readonly Pt[];
};

/** Shi–Tomasi "good features to track": strongest minimum-eigenvalue corners, spaced out. */
export function goodFeatures(level: Level, opts: FeatureOptions): Pt[] {
  const { w, h } = level.img;
  const { gx, gy } = level;
  const { maxCorners, quality = 0.02, minDistance = 6, accept, avoid = [] } = opts;
  const R = 2; // 5×5 structure-tensor window
  const pad = R + 2;
  const x0 = Math.max(pad, Math.floor(opts.bbox?.x0 ?? 0));
  const y0 = Math.max(pad, Math.floor(opts.bbox?.y0 ?? 0));
  const x1 = Math.min(w - pad - 1, Math.ceil(opts.bbox?.x1 ?? w));
  const y1 = Math.min(h - pad - 1, Math.ceil(opts.bbox?.y1 ?? h));
  if (x1 <= x0 || y1 <= y0) return [];
  const bw = x1 - x0 + 1 + 2 * R;
  const bh = y1 - y0 + 1 + 2 * R;
  // Products over the padded box, then separable box sums.
  const xx = new Float32Array(bw * bh);
  const xy = new Float32Array(bw * bh);
  const yy = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = (y + y0 - R) * w + (x + x0 - R);
      const a = gx[i];
      const b = gy[i];
      const k = y * bw + x;
      xx[k] = a * a;
      xy[k] = a * b;
      yy[k] = b * b;
    }
  }
  const boxH = (src: Float32Array) => {
    const out = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      let s = 0;
      for (let x = 0; x < 2 * R + 1; x++) s += src[y * bw + x];
      for (let x = R; x < bw - R; x++) {
        out[y * bw + x] = s;
        if (x + R + 1 < bw) s += src[y * bw + x + R + 1] - src[y * bw + x - R];
      }
    }
    return out;
  };
  const sumH = [boxH(xx), boxH(xy), boxH(yy)];
  const ew = x1 - x0 + 1;
  const eh = y1 - y0 + 1;
  const eig = new Float32Array(ew * eh);
  let maxEig = 0;
  for (let y = 0; y < eh; y++) {
    for (let x = 0; x < ew; x++) {
      let a = 0;
      let b = 0;
      let c = 0;
      for (let k = 0; k < 2 * R + 1; k++) {
        const i = (y + k) * bw + (x + R);
        a += sumH[0][i];
        b += sumH[1][i];
        c += sumH[2][i];
      }
      const e = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      eig[y * ew + x] = e;
      if (e > maxEig) maxEig = e;
    }
  }
  if (maxEig <= 0) return [];
  const thresh = maxEig * quality;
  const cands: { x: number; y: number; e: number }[] = [];
  for (let y = 1; y < eh - 1; y++) {
    for (let x = 1; x < ew - 1; x++) {
      const e = eig[y * ew + x];
      if (e < thresh) continue;
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && eig[(y + dy) * ew + x + dx] > e) {
            isMax = false;
            break;
          }
        }
      }
      if (!isMax) continue;
      const px = x + x0;
      const py = y + y0;
      if (accept && !accept(px, py)) continue;
      cands.push({ x: px, y: py, e });
    }
  }
  cands.sort((p, q) => q.e - p.e);

  // Greedy spacing on a grid of minDistance cells.
  const cell = Math.max(1, minDistance);
  const gw = Math.ceil(w / cell);
  const grid = new Map<number, Pt[]>();
  const put = (p: Pt) => {
    const k = Math.floor(p.y / cell) * gw + Math.floor(p.x / cell);
    const list = grid.get(k);
    if (list) list.push(p);
    else grid.set(k, [p]);
  };
  const free = (p: Pt) => {
    const cx = Math.floor(p.x / cell);
    const cy = Math.floor(p.y / cell);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const q of grid.get((cy + dy) * gw + cx + dx) ?? []) {
          if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 < minDistance * minDistance) return false;
        }
      }
    }
    return true;
  };
  avoid.forEach(put);
  const out: Pt[] = [];
  for (const c of cands) {
    if (out.length >= maxCorners) break;
    if (!free(c)) continue;
    const p = { x: c.x, y: c.y };
    put(p);
    out.push(p);
  }
  return out;
}

export type FlowOptions = {
  /** Half-size of the matching window (15×15 for 7). */
  radius?: number;
  iterations?: number;
  epsilon?: number;
  /** Reject windows whose minimum gradient eigenvalue (per pixel) is below this. */
  minEigen?: number;
};

export type FlowResult = { pts: Pt[]; ok: boolean[] };

/**
 * Pyramidal Lucas–Kanade: where did each point of `prev` move to in `next`?
 * `guesses` (level-0 px) seed the search, e.g. a predicted position.
 */
export function trackPoints(prev: Pyramid, next: Pyramid, pts: readonly Pt[], guesses?: readonly Pt[], opts: FlowOptions = {}): FlowResult {
  const { radius: r = 7, iterations = 12, epsilon = 0.02, minEigen = 1e-2 } = opts;
  const levels = Math.min(prev.length, next.length);
  const n = (2 * r + 1) ** 2;
  const templ = new Float32Array(n);
  const ixs = new Float32Array(n);
  const iys = new Float32Array(n);
  const outPts: Pt[] = [];
  const ok: boolean[] = [];

  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const top = 2 ** (levels - 1);
    let dx = guesses ? (guesses[k].x - p.x) / top : 0;
    let dy = guesses ? (guesses[k].y - p.y) / top : 0;
    let good = true;

    for (let L = levels - 1; L >= 0; L--) {
      const s = 2 ** L;
      const px = p.x / s;
      const py = p.y / s;
      const { img: I, gx: Ix, gy: Iy } = prev[L];
      const J = next[L].img;
      const w = I.w;
      const inside = (x: number, y: number) => x - r >= 1 && y - r >= 1 && x + r < w - 2 && y + r < I.h - 2;
      if (!inside(px, py)) {
        if (L === 0) good = false;
        if (L > 0) {
          dx *= 2;
          dy *= 2;
        }
        continue;
      }
      let sxx = 0;
      let sxy = 0;
      let syy = 0;
      let m = 0;
      for (let oy = -r; oy <= r; oy++) {
        for (let ox = -r; ox <= r; ox++) {
          const ix = sample(Ix, w, px + ox, py + oy);
          const iy = sample(Iy, w, px + ox, py + oy);
          templ[m] = sample(I.data, w, px + ox, py + oy);
          ixs[m] = ix;
          iys[m] = iy;
          sxx += ix * ix;
          sxy += ix * iy;
          syy += iy * iy;
          m++;
        }
      }
      const det = sxx * syy - sxy * sxy;
      const minEig = ((sxx + syy) / 2 - Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy)) / n;
      if (minEig < minEigen || det < 1e-9) {
        if (L === 0) good = false;
        if (L > 0) {
          dx *= 2;
          dy *= 2;
        }
        continue;
      }
      let vx = 0;
      let vy = 0;
      for (let it = 0; it < iterations; it++) {
        const qx = px + dx + vx;
        const qy = py + dy + vy;
        if (!(qx - r >= 1 && qy - r >= 1 && qx + r < J.w - 2 && qy + r < J.h - 2)) {
          good = false;
          break;
        }
        let bx = 0;
        let by = 0;
        m = 0;
        for (let oy = -r; oy <= r; oy++) {
          for (let ox = -r; ox <= r; ox++) {
            const diff = templ[m] - sample(J.data, J.w, qx + ox, qy + oy);
            bx += diff * ixs[m];
            by += diff * iys[m];
            m++;
          }
        }
        const ux = (syy * bx - sxy * by) / det;
        const uy = (sxx * by - sxy * bx) / det;
        vx += ux;
        vy += uy;
        if (ux * ux + uy * uy < epsilon * epsilon) break;
      }
      if (!good) break;
      dx += vx;
      dy += vy;
      if (L > 0) {
        dx *= 2;
        dy *= 2;
      }
    }
    const q = { x: p.x + dx, y: p.y + dy };
    outPts.push(q);
    ok.push(good && Number.isFinite(q.x) && Number.isFinite(q.y));
  }
  return { pts: outPts, ok };
}
