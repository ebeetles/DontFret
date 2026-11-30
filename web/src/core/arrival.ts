// Arrival check (SPEC §4.9): a fingertip has "arrived" once it has stayed inside the target
// radius continuously for the dwell time. Passing through doesn't count.
import type { Pt } from './types';

export type ArrivalState = { enteredAt: number | null };

export function newArrivalState(): ArrivalState {
  return { enteredAt: null };
}

/**
 * Feeds one sample (fingertip may be null when the hand is lost) and returns whether the
 * finger has arrived. Mutates `state`.
 */
export function hasArrived(
  fingertip: Pt | null,
  target: Pt,
  tolPx: number,
  dwellMs: number,
  now: number,
  state: ArrivalState,
): boolean {
  const inside = !!fingertip && Math.hypot(fingertip.x - target.x, fingertip.y - target.y) <= tolPx;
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
