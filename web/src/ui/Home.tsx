// Landing page + library (SPEC §6.3, §6.4): demo button, bundled songs, my songs, upload, paste ASCII.
import { useEffect, useRef, useState } from 'react';
import type { ServerStatus, SongMeta, Progress } from '../api/client';
import { backendConfigured, deleteSong, getProgress, listSongs } from '../api/client';
import type { LoadedShapes } from '../app/chordShapes';
import { ACCEPTED_EXTENSIONS, fetchBundledIndex, MAX_FILE_BYTES, type BundledSong } from '../app/songLoader';
import { HeroFretboard } from './HeroFretboard';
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
  disabled: 'Offline mode',
  checking: 'Connecting…',
  waking: 'Waking the server (up to a minute)',
  online: 'Server online',
  offline: "Can't reach the server",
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

  const statusLabel = STATUS_TEXT[serverStatus];
  const chordLabel =
    shapes.source === 'bundled' ? `Built-in set of ${shapes.count} chord shapes` : `${shapes.count.toLocaleString()} chord shapes${shapes.source === 'cache' ? ' (cached)' : ''}`;

  return (
    <div className="home">
      <header className="topbar">
        <span className="wordmark">Don't Fret</span>
        <div className="topbar-status" aria-live="polite">
          <span className={`status status-${serverStatus}`}>{statusLabel}</span>
          <span className="status-sep" aria-hidden>
            ·
          </span>
          <span>{chordLabel}</span>
        </div>
      </header>

      <section className="hero">
        <div className="hero-text">
          <h1>Connect the lines.</h1>
          <p className="tagline">
            Point your laptop camera at your guitar. The next notes appear right on your fretboard, with a line from each
            fingertip to where it goes next. The first time through a song, all you do is follow them.
          </p>
          <div className="row">
            <button className="btn primary big" onClick={onDemo} disabled={!!busy}>
              Watch the demo
            </button>
            <a className="btn big" href="#library">
              Pick a song
            </a>
          </div>
          <p className="hint">
            No guitar handy? The demo is a recorded run-through of Open Chord Workout. On other songs, Try in demo uses a
            simulated guitar and hand.
          </p>
        </div>
        <HeroFretboard />
      </section>

      <ul className="finger-key" aria-label="Finger colours">
        <li className="f1">Index</li>
        <li className="f2">Middle</li>
        <li className="f3">Ring</li>
        <li className="f4">Pinky</li>
        <li className="finger-key-note">Every colour on screen is a finger.</li>
      </ul>

      <section id="library" className="library">
        <div className="library-head">
          <h2>Songs</h2>
          <div className="row">
            <button className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>
              Upload a file
            </button>
            <button className="btn" onClick={() => setPasteOpen(true)} disabled={!!busy}>
              Paste a tab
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
        <p className="hint">
          Guitar Pro (.gp3–.gp, .gpx) or MusicXML with tab, up to {MAX_FILE_BYTES / 1024 / 1024} MB
          {serverStatus !== 'online' && backendConfigured && '. Uploads open now and are saved once the server is back.'}
        </p>
        {busy && (
          <p className="busy" role="status">
            {busy}
          </p>
        )}

        <h3>Included</h3>
        {bundledError && <p className="error">{bundledError}</p>}
        <ul className="songs">
          {bundled.map((b) => (
            <li key={b.slug} className="song">
              <div className="song-main">
                <h4>{b.title}</h4>
                <p className="song-meta">
                  <span className="level">{b.level.split(' · ')[0]}</span>
                  {capitalize([...b.level.split(' · ').slice(1), b.composer].join(' · '))}
                </p>
                <p className="credit">{b.credit}</p>
              </div>
              <ProgressLine p={progress[b.slug]} />
              <div className="song-actions">
                <button className="btn primary" disabled={!!busy} onClick={() => onOpenBundled(b, 'webcam')}>
                  Practice
                </button>
                <button className="btn ghost" disabled={!!busy} onClick={() => onOpenBundled(b, 'demo')}>
                  Try in demo
                </button>
              </div>
            </li>
          ))}
        </ul>

        <h3>Yours</h3>
        {!backendConfigured ? (
          <p className="empty">Saving isn't available here. Uploaded and pasted tabs open, but aren't kept after you leave.</p>
        ) : serverStatus === 'online' ? (
          <>
            {mineError && <p className="error">{mineError}</p>}
            {mine && mine.length === 0 && (
              <p className="empty">Nothing saved yet. Upload a file or paste a tab and it stays here, with your practice history.</p>
            )}
            <ul className="songs">
              {mine?.map((m) => (
                <li key={m.id} className="song">
                  <div className="song-main">
                    <h4>{m.title}</h4>
                    <p className="song-meta">
                      <span className="level">{m.format === 'alphatex' ? 'Pasted tab' : m.format === 'gp' ? 'Guitar Pro' : 'MusicXML'}</span>
                      {m.artist ? `${m.artist} · ` : ''}added {new Date(m.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <ProgressLine p={progress[m.id]} />
                  <div className="song-actions">
                    <button className="btn primary" disabled={!!busy} onClick={() => onOpenMine(m, 'webcam')}>
                      Practice
                    </button>
                    <button className="btn ghost" disabled={!!busy} onClick={() => onOpenMine(m, 'demo')}>
                      Try in demo
                    </button>
                    <button className="btn ghost danger" onClick={() => remove(m.id)} aria-label={`Delete ${m.title}`}>
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="empty">
            {serverStatus === 'offline' ? "Can't reach the server, so saved songs aren't available right now." : 'Loading your songs…'}
          </p>
        )}
      </section>

      <footer className="site-footer">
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

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function ProgressLine({ p }: { p?: Progress }) {
  if (!p || p.sessions === 0) return <span className="song-progress" />;
  const mins = Math.round(p.totalSeconds / 60);
  return (
    <p className="song-progress">
      <span className="bar" aria-hidden>
        <span style={{ width: `${Math.round(p.bestPct)}%` }} />
      </span>
      <span>
        <strong>Best {Math.round(p.bestPct)}%</strong>
        <br />
        {p.sessions} session{p.sessions === 1 ? '' : 's'} · {mins} min
      </span>
    </p>
  );
}

function PasteDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (text: string, title: string) => void }) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby="paste-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="paste-title">Paste a tab</h2>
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
