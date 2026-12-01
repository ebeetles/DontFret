// Keyboard-shortcut help (SPEC §6.2: `?` opens it).
import { useEffect, useRef } from 'react';

const SHORTCUTS: [string, string][] = [
  ['Space', 'Next beat (step) · play / pause (play-along)'],
  ['→ / ←', 'Next / previous beat'],
  ['P', 'Switch step ↔ play-along'],
  ['A', 'Advance: manually → when fingers arrive → when I play it'],
  ['[ / ]', 'Set loop start / end at the current beat'],
  ['\\', 'Clear the loop'],
  ['C', 'Recalibrate the fretboard'],
  ['M', 'Mirror the video'],
  ['G', 'Show / hide the fret grid'],
  ['F', 'Follow the guitar as it moves (live tracking) on / off'],
  ['Home', 'Back to the first beat'],
  ['?', 'This help'],
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="help-title">Keyboard shortcuts</h2>
        <dl className="shortcuts">
          {SHORTCUTS.map(([k, d]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
        <h3>Finger colors</h3>
        <p className="legend">
          <span className="f1">1 index</span> <span className="f2">2 middle</span> <span className="f3">3 ring</span>{' '}
          <span className="f4">4 pinky</span> · ○ open string · × muted
        </p>
        <button ref={ref} className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
