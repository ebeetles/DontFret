import { describe, expect, it } from 'vitest';
import { buildOverlay, FINGER_COLORS } from './overlayModel';
import { makeGeometry, homographyFromTaps } from './fretboard';
import { hasArrived, newArrivalState, toleranceFromFretWidth } from './arrival';
import type { Beat } from './types';

const g = makeGeometry('electric');
const taps = [{ x: 100, y: 300 }, { x: 100, y: 240 }, { x: 700, y: 315 }, { x: 700, y: 225 }];
const H = homographyFromTaps(g, taps);

describe('overlayModel', () => {
  const beat: Beat = {
    notes: [
      { string: 1, fret: 1, finger: 1 }, { string: 2, fret: 1, finger: 1 }, { string: 3, fret: 2, finger: 2 },
      { string: 4, fret: 3, finger: 4 }, { string: 5, fret: 0 }, { string: 6, fret: null },
    ],
    barre: { fret: 1, fromString: 1, toString: 2, finger: 1 },
    chordName: 'Fmaj7-ish',
  };
  const m = buildOverlay(beat, g, H, { nextBeats: [{ notes: [{ string: 1, fret: 5, finger: 1 }] }], viewport: { width: 800, height: 600 } });

  it('draws dots for non-barre fretted notes, colored by finger', () => {
    expect(m.dots.map((d) => d.finger)).toEqual([2, 4]);
    expect(m.dots[0].color).toBe(FINGER_COLORS[2]);
    expect(m.dots[0].label).toBe('2');
  });
  it('draws the barre, opens and mutes', () => {
    expect(m.barre?.finger).toBe(1);
    expect(m.opens).toHaveLength(1);
    expect(m.mutes).toHaveLength(1);
    // Open/muted markers sit behind the nut (left of it on this screen).
    expect(m.opens[0].p.x).toBeLessThan(100);
  });
  it('targets: one per finger, barre finger at the bar midpoint', () => {
    expect([...m.targets.keys()].sort()).toEqual([1, 2, 4]);
    const mid = m.targets.get(1)!;
    expect(mid.x).toBeCloseTo((m.barre!.a.x + m.barre!.b.x) / 2, 9);
  });
  it('zones: back of the fret to the dot, and the whole bar for a barre', () => {
    const [back, dot] = m.zones.get(2)!;
    expect(dot).toEqual(m.targets.get(2));
    // Behind the dot (toward the nut, left on this screen) but still past fret 1.
    expect(back.x).toBeLessThan(dot.x);
    expect(m.zones.get(1)).toEqual([m.barre!.a, m.barre!.b]);
  });
  it('ghosts the next beat and labels the chord', () => {
    expect(m.ghosts).toHaveLength(1);
    expect(m.ghosts[0].opacity).toBeLessThan(1);
    expect(m.chordLabel?.text).toBe('Fmaj7-ish');
  });
  it('clamps off-screen frets to the edge with an indicator', () => {
    const tiny = buildOverlay({ notes: [{ string: 1, fret: 20, finger: 1 }] }, g, H, { viewport: { width: 400, height: 600 } });
    expect(tiny.dots[0].offscreen).toBe(true);
    expect(tiny.dots[0].p.x).toBeLessThanOrEqual(400);
    expect(tiny.edges).toHaveLength(1);
  });
});

describe('arrival', () => {
  const target = { x: 100, y: 100 };
  it('requires continuous dwell inside the radius', () => {
    const s = newArrivalState();
    expect(hasArrived({ x: 102, y: 101 }, target, 10, 200, 0, s)).toBe(false);
    expect(hasArrived({ x: 101, y: 99 }, target, 10, 200, 150, s)).toBe(false);
    expect(hasArrived({ x: 100, y: 100 }, target, 10, 200, 210, s)).toBe(true);
  });
  it('passing through does not count', () => {
    const s = newArrivalState();
    hasArrived({ x: 100, y: 100 }, target, 10, 200, 0, s);
    hasArrived({ x: 140, y: 100 }, target, 10, 200, 100, s); // left the radius
    expect(hasArrived({ x: 100, y: 100 }, target, 10, 200, 250, s)).toBe(false);
    expect(hasArrived(null, target, 10, 200, 300, s)).toBe(false);
  });
  it('a zone counts anywhere along it, not just at its end', () => {
    const zone = [{ x: 60, y: 100 }, target] as const;
    const s = newArrivalState();
    hasArrived({ x: 65, y: 104 }, zone, 10, 200, 0, s);
    expect(hasArrived({ x: 66, y: 103 }, zone, 10, 200, 210, s)).toBe(true);
    expect(hasArrived({ x: 45, y: 100 }, zone, 10, 200, 300, newArrivalState())).toBe(false);
  });
  it('a dropped tracking frame does not reset the timer', () => {
    const s = newArrivalState();
    hasArrived({ x: 100, y: 100 }, target, 10, 200, 0, s);
    hasArrived(null, target, 10, 200, 100, s);
    expect(hasArrived({ x: 100, y: 100 }, target, 10, 200, 210, s)).toBe(true);
  });
  it('tolerance scales with fret width', () => {
    expect(toleranceFromFretWidth(80)).toBeGreaterThan(toleranceFromFretWidth(30));
  });
});
