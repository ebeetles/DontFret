// Fretting-hand selection (SPEC §5): the hand with the most fingertips inside the expanded
// fretboard quad, not MediaPipe's handedness label (it flips with mirroring).
import type { Finger, Pt } from '../core/types';

/** MediaPipe landmark indices of the index / middle / ring / pinky fingertips. */
export const FINGERTIP_LANDMARKS: Record<Finger, number> = { 1: 8, 2: 12, 3: 16, 4: 20 };

export function pointInConvexPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (c === 0) continue;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export function fingertips(hand: readonly Pt[]): Map<Finger, Pt> {
  const out = new Map<Finger, Pt>();
  for (const f of [1, 2, 3, 4] as Finger[]) {
    const p = hand[FINGERTIP_LANDMARKS[f]];
    if (p) out.set(f, p);
  }
  return out;
}

/** Index of the fretting hand among `hands` (landmarks in screen px), or −1 if none qualifies. */
export function selectFrettingHand(hands: readonly (readonly Pt[])[], quad: readonly Pt[]): number {
  let best = -1;
  let bestCount = 0;
  hands.forEach((hand, i) => {
    let count = 0;
    for (const p of fingertips(hand).values()) if (pointInConvexPolygon(p, quad)) count++;
    if (count > bestCount) {
      best = i;
      bestCount = count;
    }
  });
  return best;
}
