import { describe, expect, it } from 'vitest';
import { fretX, makeGeometry, pressX, stringY, widthAt, homographyFromTaps, calibrationCorners, pressPoint } from './fretboard';
import { applyHomography } from './homography';

describe('fretboard geometry', () => {
  it('puts the 12th fret at exactly half the scale length', () => {
    expect(fretX(0)).toBe(0);
    expect(fretX(12)).toBeCloseTo(0.5, 12);
    expect(fretX(24)).toBeCloseTo(0.75, 12);
  });

  it('fret spacing shrinks monotonically up the neck', () => {
    let prev = Infinity;
    for (let n = 1; n <= 22; n++) {
      const gap = fretX(n) - fretX(n - 1);
      expect(gap).toBeLessThan(prev);
      prev = gap;
    }
  });

  it('press point sits between fret n−1 and n, closer to fret n', () => {
    for (let n = 1; n <= 15; n++) {
      const x = pressX(n);
      expect(x).toBeGreaterThan(fretX(n - 1));
      expect(x).toBeLessThan(fretX(n));
      expect(x - fretX(n - 1)).toBeGreaterThan(fretX(n) - x);
    }
  });

  it('neck widens from nut to 12th fret and strings stay inside the edges', () => {
    const g = makeGeometry('electric');
    expect(widthAt(g, 0.5)).toBeCloseTo(52 / 648, 9);
    expect(widthAt(g, 0)).toBeCloseTo(43 / 648, 9);
    for (const x of [0, 0.25, 0.5]) {
      const w = widthAt(g, x);
      expect(stringY(g, 1, x)).toBeGreaterThan(-w / 2);
      expect(stringY(g, 6, x)).toBeLessThan(w / 2);
      expect(stringY(g, 1, x)).toBeLessThan(stringY(g, 6, x)); // high E on the −y side
    }
  });

  it('calibration taps map the plane corners onto the tapped screen points', () => {
    const g = makeGeometry('classical');
    const taps = [{ x: 100, y: 300 }, { x: 110, y: 240 }, { x: 600, y: 320 }, { x: 590, y: 230 }];
    const H = homographyFromTaps(g, taps);
    calibrationCorners(g).forEach((c, i) => {
      const p = applyHomography(H, c);
      expect(p.x).toBeCloseTo(taps[i].x, 6);
      expect(p.y).toBeCloseTo(taps[i].y, 6);
    });
    // A press point on the 5th fret lands between nut and 12th on screen.
    const p5 = applyHomography(H, pressPoint(g, 3, 5));
    expect(p5.x).toBeGreaterThan(100);
    expect(p5.x).toBeLessThan(600);
  });
});
