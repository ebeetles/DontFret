// Top-level screens: library ↔ practice. Owns the shape index and backend status.
import { useCallback, useEffect, useState } from 'react';
import { getSong, updateFingering, uploadSong, waitForServer, type ServerStatus, type SongMeta } from '../api/client';
import { initialShapes, refreshShapes, type LoadedShapes } from '../app/chordShapes';
import {
  FINGERING_VERSION,
  loadBundled,
  loadFromAscii,
  loadFromBytes,
  MAX_FILE_BYTES,
  formatFromFileName,
  type BundledSong,
  type LoadedSong,
} from '../app/songLoader';
import { Home } from './Home';
import { Practice, type VideoSource } from './Practice';

type Screen = { name: 'home' } | { name: 'practice'; song: LoadedSong; source: VideoSource };
type Toast = { message: string; kind: 'error' | 'info'; action?: { label: string; run: () => void } };

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [shapes, setShapes] = useState<LoadedShapes>(initialShapes);
  const [serverStatus, setServerStatus] = useState<ServerStatus>('checking');
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    waitForServer(setServerStatus).then((ok) => {
      if (ok) refreshShapes().then((s) => s && setShapes(s));
    });
  }, []);

  useEffect(() => {
    if (!toast || toast.action) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const fail = (e: unknown) => setToast({ kind: 'error', message: (e as Error).message || 'Something went wrong.' });

  const open = (song: LoadedSong, source: VideoSource) => setScreen({ name: 'practice', song, source });

  const save = useCallback(
    async (song: LoadedSong, artist?: string): Promise<void> => {
      if (serverStatus !== 'online') {
        setToast({ kind: 'info', message: 'Opened for this session. It will not be saved because the server is offline.' });
        return;
      }
      try {
        const { song: meta } = await uploadSong({
          file: new Blob([song.source as BlobPart]),
          fileName: song.fileName,
          title: song.title,
          artist,
          format: song.format,
          fingered: song.song,
          fingeringVersion: FINGERING_VERSION,
        });
        song.id = meta.id;
        song.kind = 'mine';
        setRefreshKey((k) => k + 1);
        setToast({ kind: 'info', message: `Saved “${meta.title}” to My songs.` });
      } catch (e) {
        setToast({
          kind: 'error',
          message: `Couldn't save the song: ${(e as Error).message}`,
          action: {
            label: 'Retry',
            run: () => {
              setToast(null);
              void save(song, artist);
            },
          },
        });
      }
    },
    [serverStatus],
  );

  async function withBusy<T>(label: string, fn: () => Promise<T> | T): Promise<T | undefined> {
    setBusy(label);
    // Let the busy label paint before the synchronous parse/fingering work.
    await new Promise((r) => setTimeout(r, 20));
    try {
      return await fn();
    } catch (e) {
      fail(e);
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  const onOpenBundled = (entry: BundledSong, source: VideoSource) =>
    withBusy(`Loading “${entry.title}”…`, async () => open(await loadBundled(entry, shapes.index), source));

  const onDemo = () =>
    withBusy('Loading the demo…', async () => {
      const res = await fetch('/songs/index.json');
      const list: BundledSong[] = await res.json();
      let slug = list[0]?.slug;
      try {
        const cal = await fetch('/demo/calibration.json');
        if (cal.ok) slug = (await cal.json()).song ?? slug;
      } catch {
        // No demo calibration yet; use the first bundled song.
      }
      const entry = list.find((s) => s.slug === slug) ?? list[0];
      open(await loadBundled(entry, shapes.index), 'demo');
    });

  const onUpload = (file: File) =>
    withBusy(`Reading ${file.name}…`, async () => {
      if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 1 MB.`);
      if (!formatFromFileName(file.name)) throw new Error(`${file.name} isn't a supported file. Use Guitar Pro or MusicXML.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const song = loadFromBytes({ bytes, fileName: file.name, id: `local-${Date.now()}`, kind: 'local', shapes: shapes.index });
      open(song, 'webcam');
      void save(song, (song.score as unknown as { artist?: string }).artist || undefined);
    });

  const onPaste = (text: string, title: string) =>
    withBusy('Reading tab…', () => {
      const song = loadFromAscii({ text, title, id: `local-${Date.now()}`, kind: 'local', shapes: shapes.index });
      open(song, 'webcam');
      void save(song);
    });

  const onOpenMine = (meta: SongMeta, source: VideoSource) =>
    withBusy(`Loading “${meta.title}”…`, async () => {
      const { song: rec } = await getSong(meta.id);
      const stale = rec.fingeringVersion < FINGERING_VERSION;
      const song = loadFromBytes({
        bytes: base64ToBytes(rec.data),
        fileName: `${meta.title}.${rec.format}`,
        id: rec.id,
        kind: 'mine',
        title: rec.title,
        shapes: shapes.index,
        format: rec.format,
        precomputed: stale ? undefined : rec.fingered,
      });
      if (stale || song.song !== rec.fingered) {
        updateFingering(rec.id, song.song, FINGERING_VERSION).catch(() => undefined);
      }
      open(song, source);
    });

  return (
    <>
      {screen.name === 'home' ? (
        <Home
          serverStatus={serverStatus}
          shapes={shapes}
          busy={busy}
          onOpenBundled={onOpenBundled}
          onOpenMine={onOpenMine}
          onUpload={onUpload}
          onPaste={onPaste}
          onDemo={onDemo}
          refreshKey={refreshKey}
        />
      ) : (
        <Practice
          key={`${screen.song.id}:${screen.source}`}
          song={screen.song}
          source={screen.source}
          shapes={shapes}
          serverOnline={serverStatus === 'online'}
          onExit={() => setScreen({ name: 'home' })}
          onSongChange={(s) => setScreen({ ...screen, song: s })}
        />
      )}
      {toast && (
        <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span>{toast.message}</span>
          {toast.action && (
            <button className="btn small" onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
          <button className="btn ghost small" onClick={() => setToast(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </>
  );
}
