// Landing page + library (SPEC §6.3, §6.4): demo button, bundled songs, my songs, upload, paste ASCII.
import { useEffect, useRef, useState } from 'react';
import type { ServerStatus, SongMeta, Progress } from '../api/client';
import { backendConfigured, deleteSong, getProgress, listSongs } from '../api/client';
import type { LoadedShapes } from '../app/chordShapes';
import { ACCEPTED_EXTENSIONS, fetchBundledIndex, MAX_FILE_BYTES, type BundledSong } from '../app/songLoader';
import type { VideoSource } from './Practice';

type Props = {
  serverStatus: ServerStatus;
  shapes: LoadedShapes;
  busy: string | null;
  onOpenBundled: (entry: BundledSong, source: VideoSource) => void;
  onOpenMine: (meta: SongMeta, source: VideoSource) => void;
  onUpload: (file: File) => void;
  onPaste: (text: string, title: string) => void;
  onDemo: () => void;
  refreshKey: number;
};

const STATUS_TEXT: Record<ServerStatus, string> = {
  disabled: 'Offline mode: bundled songs only',
  checking: 'Connecting to the server…',
  waking: 'Waking up the server… (free hosting sleeps; ~30–60 s)',
  online: 'Server online',
  offline: 'Server unreachable: bundled songs and chords still work',
};

export function Home({ serverStatus, shapes, busy, onOpenBundled, onOpenMine, onUpload, onPaste, onDemo, refreshKey }: Props) {
  const [bundled, setBundled] = useState<BundledSong[]>([]);
  const [bundledError, setBundledError] = useState<string | null>(null);
  const [mine, setMine] = useState<SongMeta[] | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [pasteOpen, setPasteOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchBundledIndex().then(setBundled, (e) => setBundledError((e as Error).message));
  }, []);

  useEffect(() => {
    if (serverStatus !== 'online') return;
    setMineError(null);
    listSongs().then(
      (r) => setMine(r.songs),
      (e) => setMineError((e as Error).message),
    );
  }, [serverStatus, refreshKey]);

  useEffect(() => {
    if (serverStatus !== 'online') return;
    const ids = [...bundled.map((b) => b.slug), ...(mine ?? []).map((m) => m.id)];
    ids.forEach((id) =>
      getProgress(id).then(
        (p) => setProgress((prev) => ({ ...prev, [id]: p })),
        () => undefined,
      ),
    );
  }, [serverStatus, bundled, mine]);

  async function remove(id: string) {
    if (!confirm('Delete this song from your library? This cannot be undone.')) return;
    try {
      await deleteSong(id);
      setMine((m) => m?.filter((s) => s.id !== id) ?? null);
    } catch (e) {
      setMineError((e as Error).message);
    }
  }

  return (
    <div className="home">
      <section className="hero">
        <div className="hero-text">
          <h1>
            Don't <span className="accent">Fret</span>
          </h1>
          <p className="tagline">
            Point your laptop camera at your guitar. The next notes appear right on your fretboard, with a line from each
            fingertip to where it goes next. The first time through a song, all you do is connect the lines.
          </p>
          <div className="row">
            <button className="btn primary big" onClick={onDemo} disabled={!!busy}>
              ▶ Watch the demo
            </button>
            <a className="btn ghost big" href="#library">
              Pick a song
            </a>
          </div>
          <p className="muted small">No guitar handy? The demo runs the same pipeline on a recorded (or simulated) guitar.</p>
        </div>
        <FingerLegend />
      </section>

      <div className="status-row">
        <span className={`pill status-${serverStatus}`}>{STATUS_TEXT[serverStatus]}</span>
        <span className="pill">
          Chord index:{' '}
          {shapes.source === 'bundled' ? `built-in set of ${shapes.count} shapes` : `${shapes.count.toLocaleString()} shapes${shapes.source === 'cache' ? ' (cached)' : ''}`}
        </span>
        {busy && <span className="pill info">{busy}</span>}
      </div>

      <section id="library" className="library">
        <div className="library-head">
          <h2>Library</h2>
          <div className="row">
            <button className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>
              Upload Guitar Pro / MusicXML
            </button>
            <button className="btn" onClick={() => setPasteOpen(true)} disabled={!!busy}>
              Paste ASCII tab
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPTED_EXTENSIONS}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onUpload(f);
              }}
            />
          </div>
        </div>
        <p className="muted small">
          Files up to {MAX_FILE_BYTES / 1024 / 1024} MB: .gp3 .gp4 .gp5 .gpx .gp .musicxml .xml .mxl
          {serverStatus !== 'online' && ' · uploads open now but are only saved when the server is online'}
        </p>

        <h3>Included songs</h3>
        {bundledError && <p className="error">{bundledError}</p>}
        <div className="cards">
          {bundled.map((b) => (
            <article key={b.slug} className="card">
              <div className="card-body">
                <h4>{b.title}</h4>
                <p className="muted small">
                  {b.composer} · {b.level}
                </p>
                <ProgressLine p={progress[b.slug]} />
                <p className="credit">{b.credit}</p>
              </div>
              <div className="card-actions">
                <button className="btn primary" disabled={!!busy} onClick={() => onOpenBundled(b, 'webcam')}>
                  Practice
                </button>
                <button className="btn ghost" disabled={!!busy} onClick={() => onOpenBundled(b, 'demo')}>
                  Try in demo
                </button>
              </div>
            </article>
          ))}
        </div>

        <h3>My songs</h3>
        {!backendConfigured ? (
          <p className="muted">Saving songs needs the backend (set VITE_API_URL). Uploads and pasted tabs still open for this session.</p>
        ) : serverStatus === 'online' ? (
          <>
            {mineError && <p className="error">{mineError}</p>}
            {mine && mine.length === 0 && <p className="muted">Nothing here yet. Upload a file or paste a tab.</p>}
            <div className="cards">
              {mine?.map((m) => (
                <article key={m.id} className="card">
                  <div className="card-body">
                    <h4>{m.title}</h4>
                    <p className="muted small">
                      {m.artist ? `${m.artist} · ` : ''}
                      {m.format === 'alphatex' ? 'pasted tab' : m.format.toUpperCase()} · {new Date(m.createdAt).toLocaleDateString()}
                    </p>
                    <ProgressLine p={progress[m.id]} />
                  </div>
                  <div className="card-actions">
                    <button className="btn primary" disabled={!!busy} onClick={() => onOpenMine(m, 'webcam')}>
                      Practice
                    </button>
                    <button className="btn ghost" disabled={!!busy} onClick={() => onOpenMine(m, 'demo')}>
                      Try in demo
                    </button>
                    <button className="btn ghost danger" onClick={() => remove(m.id)}>
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : (
          <p className="muted">{serverStatus === 'offline' ? 'The server is unreachable right now, so saved songs are unavailable.' : 'Waiting for the server…'}</p>
        )}
      </section>

      <footer className="site-footer muted small">
        15-114 Capstone · Tabs rendered with alphaTab · Hand tracking by MediaPipe · Chord shapes from chords-db (MIT).
        Video never leaves your browser.
      </footer>

      {pasteOpen && (
        <PasteDialog
          onClose={() => setPasteOpen(false)}
          onSubmit={(text, title) => {
            setPasteOpen(false);
            onPaste(text, title);
          }}
        />
      )}
    </div>
  );
}

function ProgressLine({ p }: { p?: Progress }) {
  if (!p || p.sessions === 0) return null;
  const mins = Math.round(p.totalSeconds / 60);
  return (
    <p className="progress small">
      <span className="bar">
        <span style={{ width: `${Math.round(p.bestPct)}%` }} />
      </span>
      {p.sessions} session{p.sessions === 1 ? '' : 's'} · {mins} min · best {Math.round(p.bestPct)}%
    </p>
  );
}

function FingerLegend() {
  return (
    <svg className="hero-art" viewBox="0 0 320 180" aria-hidden>
      <polygon points="10,60 310,40 310,150 10,128" fill="#4a2e17" />
      {[0, 1, 2, 3, 4, 5].map((s) => (
        <line key={s} x1={10} y1={66 + s * 11.6} x2={310} y2={48 + s * 18.8} stroke={s < 2 ? '#e5e5e5' : '#d4b483'} strokeWidth={0.8 + s * 0.35} />
      ))}
      {[70, 125, 175, 220, 260, 296].map((x) => (
        <line key={x} x1={x} y1={60 - (x - 10) / 15} x2={x} y2={128 + (x - 10) / 13.6} stroke="#cfcfcf" strokeWidth={2} />
      ))}
      <line x1={10} y1={58} x2={10} y2={130} stroke="#f2ead8" strokeWidth={5} />
      <line x1={150} y1={10} x2={100} y2={83} stroke="#3b82f6" strokeWidth={2} opacity={0.8} />
      <line x1={175} y1={6} x2={152} y2={106} stroke="#22c55e" strokeWidth={2} opacity={0.8} />
      <line x1={205} y1={12} x2={152} y2={125} stroke="#f97316" strokeWidth={2} opacity={0.8} />
      <circle cx={150} cy={10} r={5} fill="#3b82f6" />
      <circle cx={175} cy={6} r={5} fill="#22c55e" />
      <circle cx={205} cy={12} r={5} fill="#f97316" />
      {[
        [100, 83, '#3b82f6', '1'],
        [152, 106, '#22c55e', '2'],
        [152, 125, '#f97316', '3'],
      ].map(([x, y, c, l]) => (
        <g key={l as string}>
          <circle cx={x as number} cy={y as number} r={9} fill={c as string} stroke="#000" strokeOpacity={0.5} strokeWidth={2} />
          <text x={x as number} y={(y as number) + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">
            {l}
          </text>
        </g>
      ))}
    </svg>
  );
}

function PasteDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (text: string, title: string) => void }) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby="paste-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="paste-title">Paste an ASCII tab</h2>
        <p className="muted small">
          Six lines per system, high e on top (e|--0--3--|). Multi-digit frets and x (muted) work; techniques like h p / ~ are
          ignored. ASCII tabs have no rhythm, so they play in step mode with even beats.
        </p>
        <label className="field">
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Untitled tab" />
        </label>
        <textarea
          className="tab-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          placeholder={'e|-----0-----0---|\nB|---1-----1-----|\nG|-2-------------|\nD|---------------|\nA|-0-------------|\nE|---------------|'}
          autoFocus
        />
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!text.trim()} onClick={() => onSubmit(text, title.trim() || 'Pasted tab')}>
            Load tab
          </button>
        </div>
      </div>
    </div>
  );
}
