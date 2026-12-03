// Arrival check (SPEC §4.9): a fingertip has "arrived" once it has stayed inside the target
// radius continuously for the dwell time. Passing through doesn't count.
import type { Pt } from './types';

export type ArrivalState = { enteredAt: number | null };

export function newArrivalState(): ArrivalState {
  return { enteredAt: null };
}

/** Distance from p to the segment a–b. */
function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Feeds one sample (fingertip may be null when the hand is lost) and returns whether the
 * finger has arrived. `target` is a point or a zone (segment) the fingertip may be anywhere
 * along. Mutates `state`.
 */
export function hasArrived(
  fingertip: Pt | null,
  target: Pt | readonly [Pt, Pt],
  tolPx: number,
  dwellMs: number,
  now: number,
  state: ArrivalState,
): boolean {
  const [a, b] = Array.isArray(target) ? target : [target as Pt, target as Pt];
  if (!fingertip) return false;
  const inside = distToSegment(fingertip, a, b) <= tolPx;
  if (!inside) {
    state.enteredAt = null;
    return false;
  }
  if (state.enteredAt === null) state.enteredAt = now;
  return now - state.enteredAt >= dwellMs;
}

/** Tolerance radius scales with the on-screen fret width. */
export function toleranceFromFretWidth(fretWidthPx: number): number {
  return Math.min(70, Math.max(10, fretWidthPx * 0.55));
}
