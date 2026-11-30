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
