import { describe, expect, it } from 'vitest';
import { applyHomography, computeHomography, DegenerateQuadError, invertHomography, isValidQuad } from './homography';

const src = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const dst = [{ x: 120, y: 80 }, { x: 520, y: 110 }, { x: 480, y: 400 }, { x: 140, y: 350 }];

describe('homography', () => {
  it('maps the 4 calibration points exactly', () => {
    const H = computeHomography(src, dst);
    src.forEach((p, i) => {
      const q = applyHomography(H, p);
      expect(q.x).toBeCloseTo(dst[i].x, 9);
      expect(q.y).toBeCloseTo(dst[i].y, 9);
    });
  });

  it('round-trips with the inverse', () => {
    const H = computeHomography(src, dst);
    const Hi = invertHomography(H);
    for (const p of [{ x: 0.3, y: 0.7 }, { x: 0.9, y: 0.1 }, { x: -0.2, y: 1.4 }]) {
      const back = applyHomography(Hi, applyHomography(H, p));
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });

  it('handles real perspective (non-affine) correctly at the centre', () => {
    const H = computeHomography(src, dst);
    // The image of the square's centre is the intersection of the image diagonals.
    const c = applyHomography(H, { x: 0.5, y: 0.5 });
    const [a, b, d, e] = dst; // diagonals a–d and b–e
    const t = ((a.x - b.x) * (b.y - e.y) - (a.y - b.y) * (b.x - e.x)) / ((a.x - d.x) * (b.y - e.y) - (a.y - d.y) * (b.x - e.x));
    expect(c.x).toBeCloseTo(a.x + t * (d.x - a.x), 6);
    expect(c.y).toBeCloseTo(a.y + t * (d.y - a.y), 6);
  });

  it('rejects collinear taps', () => {
    const bad = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 0, y: 3 }];
    expect(isValidQuad(bad)).toBe(false);
    expect(() => computeHomography(src, bad)).toThrow(DegenerateQuadError);
  });

  it('rejects self-intersecting (bow-tie) quads', () => {
    const bowtie = [dst[0], dst[2], dst[1], dst[3]];
    expect(isValidQuad(bowtie)).toBe(false);
    expect(() => computeHomography(src, bowtie)).toThrow(DegenerateQuadError);
  });

  it('rejects repeated points', () => {
    expect(isValidQuad([dst[0], dst[0], dst[2], dst[3]])).toBe(false);
  });
});
