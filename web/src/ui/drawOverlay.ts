// Canvas rendering of an OverlayModel plus finger lines. Pure drawing, no state.
import type { Finger, Pt } from '../core/types';
import type { OverlayModel } from '../core/overlayModel';
import { FINGER_COLORS } from '../core/overlayModel';
import type { Segment } from '../core/fretboard';

export const ARRIVED_COLOR = '#4ade80';

export function drawGrid(ctx: CanvasRenderingContext2D, segs: Segment[], strong = false): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const s of segs) {
    ctx.strokeStyle =
      s.kind === 'nut' ? 'rgba(255,255,255,0.95)' : s.kind === 'string' ? 'rgba(250,204,21,0.7)' : 'rgba(255,255,255,0.6)';
    ctx.lineWidth = s.kind === 'nut' ? 3 : strong ? 1.6 : 1;
    if (!strong && s.kind !== 'nut') ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(s.a.x, s.a.y);
    ctx.lineTo(s.b.x, s.b.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function disc(ctx: CanvasRenderingContext2D, p: Pt, r: number, fill: string, alpha = 1): void {
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.globalAlpha = 1;
}

export type LineState = { tips: Map<Finger, Pt>; arrived: Set<Finger>; intensity: number };

export function drawOverlay(ctx: CanvasRenderingContext2D, m: OverlayModel, lines: LineState | null): void {
  const r = m.dotRadius;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const gh of m.ghosts) disc(ctx, gh.p, r * 0.8, gh.color, gh.opacity);

  // Finger lines go under the dots so the numbers stay readable.
  if (lines) {
    for (const [finger, target] of m.targets) {
      const tip = lines.tips.get(finger);
      if (!tip) continue;
      const arrived = lines.arrived.has(finger);
      ctx.strokeStyle = arrived ? ARRIVED_COLOR : FINGER_COLORS[finger];
      ctx.globalAlpha = arrived ? 0.95 : 0.35 + 0.6 * lines.intensity;
      ctx.lineWidth = arrived ? 3.5 : 1.5 + 2.5 * lines.intensity;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      disc(ctx, tip, 4, arrived ? ARRIVED_COLOR : FINGER_COLORS[finger], 0.9);
    }
  }

  if (m.barre) {
    const { a, b, color, thickness, finger } = m.barre;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = thickness + 4;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = lines?.arrived.has(finger) ? ARRIVED_COLOR : color;
    ctx.lineWidth = thickness;
    ctx.stroke();
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(r * 1.1)}px system-ui, sans-serif`;
    ctx.fillText(String(finger), mid.x, mid.y);
  }

  for (const d of m.dots) {
    disc(ctx, d.p, r + 2, 'rgba(0,0,0,0.55)');
    const arrived = d.finger !== undefined && lines?.arrived.has(d.finger);
    disc(ctx, d.p, r, arrived ? ARRIVED_COLOR : d.color);
    if (d.label) {
      ctx.fillStyle = arrived ? '#052e16' : '#fff';
      ctx.font = `700 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
      ctx.fillText(d.label, d.p.x, d.p.y + 0.5);
    }
  }

  ctx.lineWidth = 2;
  for (const o of m.opens) {
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(o.p.x, o.p.y, r * 0.6, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const x of m.mutes) {
    const s = r * 0.5;
    ctx.strokeStyle = '#f87171';
    ctx.beginPath();
    ctx.moveTo(x.p.x - s, x.p.y - s);
    ctx.lineTo(x.p.x + s, x.p.y + s);
    ctx.moveTo(x.p.x + s, x.p.y - s);
    ctx.lineTo(x.p.x - s, x.p.y + s);
    ctx.stroke();
  }

  for (const e of m.edges) {
    ctx.save();
    ctx.translate(e.p.x, e.p.y);
    ctx.rotate(e.angle);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -8);
    ctx.lineTo(-6, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#facc15';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillText(`fret ${e.fret}`, e.p.x, e.p.y - 16);
  }

  if (m.chordLabel) {
    const { p, text } = m.chordLabel;
    ctx.font = `800 ${Math.round(Math.max(16, r * 2))}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 16;
    const h = Math.max(24, r * 2.6);
    ctx.fillStyle = 'rgba(15,23,42,0.85)';
    ctx.beginPath();
    ctx.roundRect(p.x - w / 2, p.y - h / 2, w, h, 6);
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    ctx.fillText(text, p.x, p.y + 1);
  }
  ctx.restore();
}
