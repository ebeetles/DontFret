// Landing-page illustration of the core idea: fingertips follow their lines onto the next chord.
// Loops C → Am → D → G; holds still (fingers on their way to C) for prefers-reduced-motion.
import { useEffect, useState } from 'react';

const FINGER = ['', '#3b82f6', '#22c55e', '#f97316', '#a855f7'];
// [finger, string (1 = high e), fret]
const CHORDS: { name: string; notes: [number, number, number][] }[] = [
  { name: 'C', notes: [[1, 2, 1], [2, 4, 2], [3, 5, 3]] },
  { name: 'Am', notes: [[1, 2, 1], [2, 4, 2], [3, 3, 2]] },
  { name: 'D', notes: [[1, 3, 2], [2, 1, 2], [3, 2, 3]] },
  { name: 'G', notes: [[2, 5, 2], [3, 6, 3], [4, 1, 3]] },
];
const MOVE_MS = 1300;
const HOLD_MS = 1000;
const LIFT_MS = 400;
const CYCLE_MS = MOVE_MS + HOLD_MS + LIFT_MS;
const LIFT = { x: -26, y: -64 };

const NUT = 40;
const fretX = (f: number) => NUT + 1650 * (1 - Math.pow(2, -f / 12));
const top = (x: number) => 70 - 0.035 * (x - NUT);
const bottom = (x: number) => 204 + 0.045 * (x - NUT);
const stringY = (s: number, x: number) => top(x) + (0.08 + (s - 1) * 0.168) * (bottom(x) - top(x));
const target = (s: number, f: number) => {
  const x = fretX(f - 1) + 0.7 * (fretX(f) - fretX(f - 1));
  return { x, y: stringY(s, x) };
};
const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
const lifted = (p: { x: number; y: number }) => ({ x: p.x + LIFT.x, y: p.y + LIFT.y });

const FRETS = Array.from({ length: 7 }, (_, i) => i + 1);
const INLAYS = [3, 5, 7];

/** Where every finger is `t` ms into the loop. */
function pose(t: number) {
  const k = Math.floor(t / CYCLE_MS) % CHORDS.length;
  const into = t % CYCLE_MS;
  const chord = CHORDS[k];
  const prev = CHORDS[(k + CHORDS.length - 1) % CHORDS.length];
  return {
    k,
    fingers: chord.notes.map(([finger, s, f]) => {
      const goal = target(s, f);
      const before = prev.notes.find((n) => n[0] === finger);
      const from = lifted(before ? target(before[1], before[2]) : { x: goal.x - 40, y: goal.y });
      let tip;
      if (into < MOVE_MS) {
        const u = ease(into / MOVE_MS);
        tip = { x: from.x + (goal.x - from.x) * u, y: from.y + (goal.y - from.y) * u - Math.sin(Math.PI * u) * 14 };
      } else if (into < MOVE_MS + HOLD_MS) {
        tip = goal;
      } else {
        const u = ease((into - MOVE_MS - HOLD_MS) / LIFT_MS);
        const up = lifted(goal);
        tip = { x: goal.x + (up.x - goal.x) * u, y: goal.y + (up.y - goal.y) * u };
      }
      const landed = into >= MOVE_MS * 0.97 && into < MOVE_MS + HOLD_MS;
      return { finger, goal, tip, landed };
    }),
  };
}

export function HeroFretboard() {
  const [t, setT] = useState(MOVE_MS * 0.55);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const start = performance.now() - MOVE_MS * 0.55;
    const tick = (now: number) => {
      setT(now - start);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const { k, fingers } = pose(t);
  const end = fretX(7.75);

  return (
    <figure className="hero-figure">
      <svg className="hero-board" viewBox="0 0 640 260" role="img" aria-label="Coloured fingertips following lines onto the next chord on a fretboard">
        <polygon className="hb-wood" points={`${NUT},${top(NUT)} ${end},${top(end)} ${end},${bottom(end)} ${NUT},${bottom(NUT)}`} />
        {INLAYS.map((f) => {
          const x = (fretX(f - 1) + fretX(f)) / 2;
          return <circle key={f} className="hb-inlay" cx={x} cy={(top(x) + bottom(x)) / 2} r={7} />;
        })}
        {FRETS.map((f) => (
          <line key={f} className="hb-fret" x1={fretX(f)} y1={top(fretX(f))} x2={fretX(f)} y2={bottom(fretX(f))} />
        ))}
        <line className="hb-nut" x1={NUT} y1={top(NUT) - 2} x2={NUT} y2={bottom(NUT) + 2} />
        {[1, 2, 3, 4, 5, 6].map((s) => (
          <line
            key={s}
            className={s <= 2 ? 'hb-string plain' : 'hb-string wound'}
            x1={NUT}
            y1={stringY(s, NUT)}
            x2={end}
            y2={stringY(s, end)}
            style={{ strokeWidth: 1 + (s - 1) * 0.45 }}
          />
        ))}
        {fingers.map(({ finger, goal, tip, landed }) => (
          <g key={`${k}-${finger}`} style={{ color: FINGER[finger] }}>
            <line className="hb-line" x1={tip.x} y1={tip.y} x2={goal.x} y2={goal.y} />
            <circle className={landed ? 'hb-target landed' : 'hb-target'} cx={goal.x} cy={goal.y} r={13} />
            <text className="hb-num" x={goal.x} y={goal.y + 5}>
              {finger}
            </text>
            {!landed && <circle className="hb-tip" cx={tip.x} cy={tip.y} r={8} />}
          </g>
        ))}
      </svg>
      <figcaption className="hero-caption">
        {CHORDS.map((c, i) => (
          <span key={c.name} className={i === k ? 'on' : undefined}>
            {c.name}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
