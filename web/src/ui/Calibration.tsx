// Calibration flow (SPEC §6.1): 4 guided taps, then a confirmation view with the fretboard
// drawn over the video and draggable corners. Taps are stored in normalized, unmirrored
// video coordinates so they survive resizes and the mirror toggle.
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Pt } from '../core/types';
import { fretboardLines, homographyFromTaps, INLAY_FRETS, inlayPoint, makeGeometry, type GuitarPreset } from '../core/fretboard';
import { applyHomography, DegenerateQuadError, multiplyMat3, type Mat3 } from '../core/homography';
import type { Calibration as Cal } from '../app/calibrationStore';

const STEPS = [
  { label: 'Nut, low-E side', hint: 'where the nut meets the fretboard edge next to the thickest string' },
  { label: 'Nut, high-E side', hint: 'where the nut meets the fretboard edge next to the thinnest string' },
  { label: '12th fret, low-E side', hint: 'on the 12th fret wire (just past the double-dot inlay), thick-string edge' },
  { label: '12th fret, high-E side', hint: 'on the 12th fret wire, thin-string edge' },
];

export function displayMatrix(w: number, h: number, mirror: boolean): Mat3 {
  return mirror ? [-w, 0, w, 0, h, 0, 0, 0, 1] : [w, 0, 0, 0, h, 0, 0, 0, 1];
}

type Props = {
  width: number;
  height: number;
  mirror: boolean;
  preset: GuitarPreset;
  initialTaps?: Pt[];
  onPresetChange: (p: GuitarPreset) => void;
  onSave: (cal: Cal) => void;
  onCancel?: () => void;
  /** Where to render the instructions (outside the video, so they never cover a corner). */
  panelHost?: HTMLElement | null;
};

export function Calibration({ width, height, mirror, preset, initialTaps, onPresetChange, onSave, onCancel, panelHost }: Props) {
  const portal = (node: ReactNode) => (panelHost ? createPortal(node, panelHost) : node);
  const [taps, setTaps] = useState<Pt[]>(initialTaps ?? []);
  const [error, setError] = useState<string | null>(null);
  const dragging = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const toDisplay = (p: Pt): Pt => ({ x: (mirror ? 1 - p.x : p.x) * width, y: p.y * height });
  const fromEvent = (e: ReactPointerEvent): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    const dx = (e.clientX - r.left) / r.width;
    const dy = (e.clientY - r.top) / r.height;
    return { x: Math.min(1, Math.max(0, mirror ? 1 - dx : dx)), y: Math.min(1, Math.max(0, dy)) };
  };

  const geometry = useMemo(() => makeGeometry(preset), [preset]);
  const H = useMemo(() => {
    if (taps.length < 4) return null;
    try {
      return multiplyMat3(displayMatrix(width, height, mirror), homographyFromTaps(geometry, taps));
    } catch (e) {
      if (e instanceof DegenerateQuadError) return null;
      throw e;
    }
  }, [taps, geometry, width, height, mirror]);

  const confirming = taps.length === 4;

  function onPointerDown(e: ReactPointerEvent) {
    const p = fromEvent(e);
    if (!confirming) {
      const next = [...taps, p];
      setTaps(next);
      if (next.length === 4) {
        try {
          homographyFromTaps(geometry, next);
          setError(null);
        } catch {
          setError("Those four taps don't form a fretboard shape (two taps may be swapped or in a line). Try again.");
          setTaps([]);
        }
      }
      return;
    }
    // Grab the nearest corner handle.
    const d = toDisplay(p);
    let best = -1;
    let bestDist = 28;
    taps.forEach((t, i) => {
      const td = toDisplay(t);
      const dist = Math.hypot(td.x - d.x, td.y - d.y);
      if (dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    });
    if (best >= 0) {
      dragging.current = best;
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  }

  function onPointerMove(e: ReactPointerEvent) {
    if (dragging.current === null) return;
    const p = fromEvent(e);
    setTaps((prev) => prev.map((t, i) => (i === dragging.current ? p : t)));
  }

  function onPointerUp() {
    dragging.current = null;
  }

  const lines = H ? fretboardLines(geometry, H, 12) : [];
  const inlays = H ? INLAY_FRETS.filter((f) => f <= 12).map((f) => applyHomography(H, inlayPoint(f))) : [];

  return (
    <div className="calibration">
      <svg
        ref={svgRef}
        className="calibration-svg"
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ cursor: confirming ? 'grab' : 'crosshair' }}
      >
        {lines.map((s, i) => (
          <line
            key={i}
            x1={s.a.x}
            y1={s.a.y}
            x2={s.b.x}
            y2={s.b.y}
            className={`cal-line cal-${s.kind}`}
          />
        ))}
        {inlays.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={4} className="cal-inlay" />
        ))}
        {taps.map((t, i) => {
          const d = toDisplay(t);
          return (
            <g key={i} className={confirming ? 'cal-handle' : 'cal-tap'}>
              <circle cx={d.x} cy={d.y} r={confirming ? 13 : 8} />
              <text x={d.x} y={d.y + 4}>{i + 1}</text>
            </g>
          );
        })}
      </svg>

      {portal(
      <div className="calibration-panel" onPointerDown={(e) => e.stopPropagation()}>
        {!confirming ? (
          <>
            <div className="cal-step">Calibrate · step {taps.length + 1} of 4</div>
            <CornerDiagram active={taps.length} />
            <p className="cal-instruction">
              Tap the <strong>{STEPS[taps.length].label}</strong>: {STEPS[taps.length].hint}.
            </p>
            {error && <p className="cal-error" role="alert">{error}</p>}
            <div className="row">
              {taps.length > 0 && (
                <button className="btn ghost" onClick={() => setTaps(taps.slice(0, -1))}>
                  Undo tap
                </button>
              )}
              {onCancel && (
                <button className="btn ghost" onClick={onCancel}>
                  Cancel
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="cal-step">Check the fit</div>
            <p className="cal-instruction">
              The yellow lines should sit on your strings and the white lines on your frets. Drag the numbered corners to
              fine-tune.
            </p>
            {!H && <p className="cal-error" role="alert">The corners are crossed. Drag them back into a fretboard shape.</p>}
            <label className="field">
              Guitar
              <select value={preset} onChange={(e) => onPresetChange(e.target.value as GuitarPreset)}>
                <option value="electric">Electric (43→52 mm neck)</option>
                <option value="acoustic">Acoustic (44→54 mm)</option>
                <option value="classical">Classical (52→62 mm)</option>
              </select>
            </label>
            <div className="row">
              <button className="btn primary" disabled={!H} onClick={() => onSave({ taps: taps as Cal['taps'], preset, mirror })}>
                Looks right
              </button>
              <button className="btn ghost" onClick={() => setTaps([])}>
                Redo taps
              </button>
            </div>
          </>
        )}
      </div>,
      )}
    </div>
  );
}

function CornerDiagram({ active }: { active: number }) {
  // Schematic neck: nut on the left, 12th fret on the right, low E at the bottom.
  const corners = [
    { x: 30, y: 62 },
    { x: 30, y: 18 },
    { x: 190, y: 66 },
    { x: 190, y: 14 },
  ];
  return (
    <svg className="corner-diagram" viewBox="0 0 220 84" aria-hidden>
      <polygon points="30,18 190,14 190,66 30,62" className="cd-neck" />
      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => {
        const x = 30 + 160 * (1 - Math.pow(2, -n / 12)) * 2;
        return <line key={n} x1={x} y1={18 - (x - 30) / 40} x2={x} y2={62 + (x - 30) / 40} className="cd-fret" />;
      })}
      {[0, 1, 2, 3, 4, 5].map((s) => (
        <line key={s} x1={30} y1={22 + s * 7.2} x2={190} y2={19 + s * 8.6} className="cd-string" style={{ strokeWidth: 0.6 + s * 0.25 }} />
      ))}
      <line x1={30} y1={16} x2={30} y2={64} className="cd-nut" />
      <text x={6} y={46} className="cd-label">nut</text>
      <text x={176} y={80} className="cd-label">12th</text>
      <text x={60} y={80} className="cd-label">low E (thick)</text>
      <text x={60} y={10} className="cd-label">high E (thin)</text>
      {corners.map((c, i) => (
        <circle key={i} cx={c.x} cy={c.y} r={i === active ? 6 : 4} className={i === active ? 'cd-active' : i < active ? 'cd-done' : 'cd-todo'} />
      ))}
    </svg>
  );
}
