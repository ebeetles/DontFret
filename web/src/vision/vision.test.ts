import { describe, expect, it } from 'vitest';
import { selectFrettingHand, pointInConvexPolygon } from './handSelect';
import { OneEuroFilter } from './smoothing';

const quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
function hand(tipX: number): { x: number; y: number }[] {
  return Array.from({ length: 21 }, () => ({ x: tipX, y: 25 }));
}

describe('hand selection', () => {
  it('point in convex polygon', () => {
    expect(pointInConvexPolygon({ x: 50, y: 25 }, quad)).toBe(true);
    expect(pointInConvexPolygon({ x: 150, y: 25 }, quad)).toBe(false);
  });
  it('picks the hand with fingertips on the fretboard', () => {
    expect(selectFrettingHand([hand(300), hand(50)], quad)).toBe(1);
    expect(selectFrettingHand([hand(300)], quad)).toBe(-1);
  });
});

describe('OneEuroFilter', () => {
  it('passes the first sample and smooths jitter', () => {
    const f = new OneEuroFilter(1, 0);
    expect(f.filter(10, 0)).toBe(10);
    const out = f.filter(20, 16);
    expect(out).toBeGreaterThan(10);
    expect(out).toBeLessThan(20);
  });
});
