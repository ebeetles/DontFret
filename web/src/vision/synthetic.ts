// Simulated guitar view for demo mode when no recorded clip is available: a perspective
// fretboard drawn through the same geometry + homography the overlay uses, gently swaying so
// live fretboard tracking has something to follow, plus a simulated fretting hand whose
// fingertips glide toward their targets. Graders can watch the lines → arrival → auto-advance
// loop without a guitar or a webcam.
import type { Finger, Pt } from '../core/types';
import { fretX, homographyFromTaps, INLAY_FRETS, inlayPoint, makeGeometry, MAX_FRET, neckQuad, stringY, widthAt } from '../core/fretboard';
import { applyHomography, scaleHomography } from '../core/homography';
import type { Calibration } from '../app/calibrationStore';

export const SYNTH_W = 1280;
export const SYNTH_H = 720;

/** A fretboard seen from a slightly raised, angled camera (normalized coords), framed so the
 *  whole neck up to MAX_FRET is in view. */
export const SYNTHETIC_CALIBRATION: Calibration = {
  preset: 'acoustic',
  taps: [
    { x: 0.07, y: 0.635 },
    { x: 0.08, y: 0.405 },
    { x: 0.62, y: 0.69 },
    { x: 0.61, y: 0.335 },
  ],
  mirror: false,
};

/** The guitar alone on a transparent canvas (SYNTH_W × SYNTH_H). */
export function renderSyntheticFretboard(cal: Calibration = SYNTHETIC_CALIBRATION): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SYNTH_W;
  canvas.height = SYNTH_H;
  const ctx = canvas.getContext('2d')!;
  const g = makeGeometry(cal.preset);
  const H = scaleHomography(homographyFromTaps(g, cal.taps), SYNTH_W, SYNTH_H);
  const P = (p: Pt) => applyHomography(H, p);

  const poly = (pts: Pt[], fill: string) => {
    ctx.beginPath();
    pts.map(P).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  // Headstock and neck.
  poly(neckQuad(g, -0.09, 0, 1.15), '#3b2614');
  poly(neckQuad(g, 0, fretX(MAX_FRET), 1), '#4a2e17');

  // Frets.
  for (let n = 1; n <= MAX_FRET; n++) {
    const x = fretX(n);
    const w = widthAt(g, x) / 2;
    const a = P({ x, y: -w });
    const b = P({ x, y: w });
    ctx.strokeStyle = '#c9c9c9';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  // Nut.
  const na = P({ x: 0, y: -g.nutWidth / 2 });
  const nb = P({ x: 0, y: g.nutWidth / 2 });
  ctx.strokeStyle = '#f2ead8';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(na.x, na.y);
  ctx.lineTo(nb.x, nb.y);
  ctx.stroke();

  // Inlays.
  ctx.fillStyle = '#e8e2d4';
  for (const f of INLAY_FRETS) {
    const c = inlayPoint(f);
    if (f === 12) {
      for (const dy of [-0.012, 0.012]) {
        const p = P({ x: c.x, y: dy });
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const p = P(c);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Strings: thicker toward low E.
  for (let s = 1; s <= 6; s++) {
    const a = P({ x: -0.09, y: stringY(g, s, 0) * 0.85 });
    const m = P({ x: 0, y: stringY(g, s, 0) });
    const b = P({ x: fretX(MAX_FRET), y: stringY(g, s, fretX(MAX_FRET)) });
    ctx.strokeStyle = s <= 2 ? '#e6e6e6' : '#d4b483';
    ctx.lineWidth = 1 + s * 0.45;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(m.x, m.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  return canvas;
}

/** Sway of the simulated guitar at time t (ms): a similarity transform about the frame center. */
export function syntheticSway(t: number): { theta: number; tx: number; ty: number; scale: number } {
  return {
    theta: 0.05 * Math.sin(t / 2900) + 0.015 * Math.sin(t / 830),
    tx: 0.05 * SYNTH_W * Math.sin(t / 3700),
    ty: 0.07 * SYNTH_H * Math.sin(t / 2300 + 1),
    scale: 1 + 0.04 * Math.sin(t / 5100),
  };
}

/** Where the calibration taps truly are at time t (for checking the tracker). */
export function syntheticTaps(t: number, moving: boolean, cal: Calibration = SYNTHETIC_CALIBRATION): Pt[] {
  if (!moving) return cal.taps.map((p) => ({ ...p }));
  const { theta, tx, ty, scale } = syntheticSway(t);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return cal.taps.map((p) => {
    const x = (p.x - 0.5) * SYNTH_W;
    const y = (p.y - 0.5) * SYNTH_H;
    return { x: (scale * (c * x - s * y) + tx) / SYNTH_W + 0.5, y: (scale * (s * x + c * y) + ty) / SYNTH_H + 0.5 };
  });
}

/** Draws the (optionally swaying) simulated guitar into a stage canvas each frame. */
export class SyntheticGuitar {
  private base: HTMLCanvasElement;
  constructor(
    readonly canvas: HTMLCanvasElement,
    cal: Calibration = SYNTHETIC_CALIBRATION,
  ) {
    canvas.width = SYNTH_W;
    canvas.height = SYNTH_H;
    this.base = renderSyntheticFretboard(cal);
  }

  draw(t: number, moving: boolean): void {
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, SYNTH_H);
    bg.addColorStop(0, '#2a2622');
    bg.addColorStop(1, '#14110f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, SYNTH_W, SYNTH_H);
    if (moving) {
      const { theta, tx, ty, scale } = syntheticSway(t);
      ctx.translate(SYNTH_W / 2 + tx, SYNTH_H / 2 + ty);
      ctx.rotate(theta);
      ctx.scale(scale, scale);
      ctx.translate(-SYNTH_W / 2, -SYNTH_H / 2);
    }
    ctx.drawImage(this.base, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}

/** Simulated fingertips (display px) that chase their targets with a human-ish lag. */
export class SimulatedHand {
  private tips = new Map<Finger, Pt>();
  private rest = new Map<Finger, Pt>();
  private lastTargetsKey = '';
  private moveStartedAt = 0;

  /** Resting positions hover above the neck near the current hand position. */
  setRest(anchor: Pt, spread: number): void {
    ([1, 2, 3, 4] as Finger[]).forEach((f, i) => {
      this.rest.set(f, { x: anchor.x + (i - 1) * spread, y: anchor.y - spread * (1.4 + 0.15 * i) });
    });
  }

  /** `beatKey` identifies the shape being reached for (targets move with the guitar, so not their pixels).
   *  `beatMs` is how long that beat lasts: the hand reads and moves faster on short notes. */
  update(targets: Map<Finger, Pt>, now: number, dtMs: number, beatKey: string | number, beatMs = 1500): Map<Finger, Pt> {
    const key = `${beatKey}:${[...targets.keys()].join(',')}`;
    if (key !== this.lastTargetsKey) {
      this.lastTargetsKey = key;
      this.moveStartedAt = now;
    }
    // Pause briefly before moving, like a player reading the next shape.
    const moving = now - this.moveStartedAt > Math.min(450, beatMs * 0.2);
    const k = 1 - Math.exp(-dtMs / Math.min(140, beatMs * 0.15));
    for (const f of [1, 2, 3, 4] as Finger[]) {
      const goal = (moving && targets.get(f)) || this.rest.get(f);
      if (!goal) continue;
      const cur = this.tips.get(f) ?? this.rest.get(f) ?? goal;
      const wobble = Math.sin(now / 260 + f) * 0.6;
      this.tips.set(f, { x: cur.x + (goal.x - cur.x) * k + wobble * 0.2, y: cur.y + (goal.y - cur.y) * k + wobble * 0.2 });
    }
    return new Map(this.tips);
  }
}
