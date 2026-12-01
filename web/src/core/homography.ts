// Planar homography via the Direct Linear Transform (SPEC §4.2).
import type { Pt } from './types';

/** Row-major 3×3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export class DegenerateQuadError extends Error {
  constructor(message = 'The four points do not form a valid quadrilateral.') {
    super(message);
    this.name = 'DegenerateQuadError';
  }
}

const EPS = 1e-9;

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * A quad is valid when, taken in the given cyclic order, it is strictly convex:
 * no three points collinear and no self-intersection (bow-tie).
 */
export function isValidQuad(pts: readonly Pt[]): boolean {
  if (pts.length !== 4 || pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    return false;
  }
  // Scale tolerance by the quad's size so it works in pixels and in normalized units.
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (size < EPS) return false;
  const tol = 1e-6 * size * size;

  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]);
    if (Math.abs(c) <= tol) return false; // three consecutive points collinear
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false; // concave or self-intersecting
  }
  return true;
}

/** Solves A x = b in place with Gaussian elimination and partial pivoting. */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) throw new DegenerateQuadError('Singular system.');
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Homography H with H·src[i] ≅ dst[i]. Both quads must be given in the same cyclic
 * order (around the quad, not criss-cross). Throws DegenerateQuadError otherwise.
 */
export function computeHomography(src: readonly Pt[], dst: readonly Pt[]): Mat3 {
  if (!isValidQuad(src) || !isValidQuad(dst)) throw new DegenerateQuadError();
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H: Mat3, p: Pt): Pt {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

export function invertHomography(H: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new DegenerateQuadError('Homography is not invertible.');
  const inv: Mat3 = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ];
  // Normalize so the last entry is 1 (when possible) for readability.
  const s = Math.abs(inv[8]) > 1e-12 ? inv[8] : det;
  return inv.map((v) => v / s) as Mat3;
}

/** Pre-multiplies H by a scale (e.g. normalized video coords → pixels). */
export function scaleHomography(H: Mat3, sx: number, sy: number): Mat3 {
  return [H[0] * sx, H[1] * sx, H[2] * sx, H[3] * sy, H[4] * sy, H[5] * sy, H[6], H[7], H[8]];
}

/** Matrix product A·B (apply B first, then A). */
export function multiplyMat3(A: Mat3, B: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
    }
  }
  return out as Mat3;
}

/** Hartley normalization: centroid at the origin, mean distance √2. Returns T and T·pts. */
function normalizePoints(pts: readonly Pt[]): { T: Mat3; out: Pt[] } {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p.x, 0) / n;
  const cy = pts.reduce((s, p) => s + p.y, 0) / n;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / n;
  const k = d > EPS ? Math.SQRT2 / d : 1;
  return { T: [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1], out: pts.map((p) => ({ x: k * (p.x - cx), y: k * (p.y - cy) })) };
}

/**
 * Least-squares homography from N ≥ 4 correspondences in any order (normalized DLT with
 * h33 = 1, solved through the normal equations). Throws DegenerateQuadError if singular.
 */
export function fitHomography(src: readonly Pt[], dst: readonly Pt[]): Mat3 {
  if (src.length < 4 || src.length !== dst.length) throw new DegenerateQuadError('Need at least 4 correspondences.');
  const s = normalizePoints(src);
  const d = normalizePoints(dst);
  const AtA = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const Atb = new Array<number>(8).fill(0);
  const accumulate = (row: number[], rhs: number) => {
    for (let i = 0; i < 8; i++) {
      if (row[i] === 0) continue;
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < src.length; i++) {
    const { x, y } = s.out[i];
    const { x: u, y: v } = d.out[i];
    accumulate([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    accumulate([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solveLinear(AtA, Atb);
  const Hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const H = multiplyMat3(invertHomography(d.T), multiplyMat3(Hn, s.T));
  return H.map((v) => v / H[8]) as Mat3;
}

export type RansacOptions = {
  /** Max reprojection error (in dst units) for an inlier. */
  threshold: number;
  maxIterations?: number;
  confidence?: number;
  rng?: () => number;
};

export type RansacResult = { H: Mat3; inliers: boolean[]; count: number };

function nearlyCollinear(a: Pt, b: Pt, c: Pt): boolean {
  const area = Math.abs(cross(a, b, c));
  const scale = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - a.x, c.y - a.y));
  return area < 0.01 * scale * scale;
}

/** RANSAC over 4-point samples, then a least-squares refit on the inliers. Null if nothing fits. */
export function ransacHomography(src: readonly Pt[], dst: readonly Pt[], opts: RansacOptions): RansacResult | null {
  const n = src.length;
  if (n < 4 || n !== dst.length) return null;
  const { threshold, maxIterations = 300, confidence = 0.995, rng = Math.random } = opts;
  const t2 = threshold * threshold;
  const mark = (H: Mat3) => {
    const inl = new Array<boolean>(n);
    let count = 0;
    for (let i = 0; i < n; i++) {
      const p = applyHomography(H, src[i]);
      const e = (p.x - dst[i].x) ** 2 + (p.y - dst[i].y) ** 2;
      inl[i] = e <= t2;
      if (inl[i]) count++;
    }
    return { inl, count };
  };

  let best: RansacResult | null = null;
  let needed = maxIterations;
  for (let it = 0; it < needed && it < maxIterations; it++) {
    const idx: number[] = [];
    while (idx.length < 4) {
      const k = Math.floor(rng() * n);
      if (!idx.includes(k)) idx.push(k);
    }
    const s4 = idx.map((k) => src[k]);
    const d4 = idx.map((k) => dst[k]);
    let collinear = false;
    for (let a = 0; a < 4 && !collinear; a++) {
      const [p, q, r] = [0, 1, 2, 3].filter((k) => k !== a);
      collinear = nearlyCollinear(s4[p], s4[q], s4[r]) || nearlyCollinear(d4[p], d4[q], d4[r]);
    }
    if (collinear) continue;
    let H: Mat3;
    try {
      H = fitHomography(s4, d4);
    } catch {
      continue;
    }
    const { inl, count } = mark(H);
    if (!best || count > best.count) {
      best = { H, inliers: inl, count };
      const w = count / n;
      const denom = Math.log(1 - Math.pow(w, 4));
      needed = denom < 0 ? Math.min(maxIterations, Math.ceil(Math.log(1 - confidence) / denom)) : maxIterations;
    }
  }
  if (!best || best.count < 4) return null;

  // Refit on the inliers (twice: the refit can pick up a few borderline points).
  for (let pass = 0; pass < 2; pass++) {
    const si = src.filter((_, i) => best!.inliers[i]);
    const di = dst.filter((_, i) => best!.inliers[i]);
    try {
      const H = fitHomography(si, di);
      const { inl, count } = mark(H);
      if (count < best.count) break;
      best = { H, inliers: inl, count };
    } catch {
      break;
    }
  }
  return best;
}
