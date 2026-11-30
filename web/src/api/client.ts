// Backend client. Every call has a timeout and a friendly error; the app never depends on the
// backend being up (Render's free tier sleeps and takes ~30–60 s to wake).
import type { ChordShape } from '../core/chordMatch';
import type { TabSong } from '../core/types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export const backendConfigured = API_BASE.length > 0;

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const DEVICE_KEY = 'df.deviceId';

/** Anonymous device id (not auth): scopes "my songs" to this browser. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return '00000000-0000-4000-8000-000000000000';
  }
}

type RequestOpts = { method?: string; body?: BodyInit | object; timeoutMs?: number; keepalive?: boolean };

async function request<T>(path: string, opts: RequestOpts = {}): Promise<T> {
  if (!backendConfigured) throw new ApiError('No backend configured (offline mode).');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  const headers: Record<string, string> = { 'X-Device-Id': deviceId() };
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData || typeof opts.body === 'string') body = opts.body;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal: ctrl.signal,
      keepalive: opts.keepalive,
    });
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error ?? `Server error (${res.status}).`, res.status);
    return data as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === 'AbortError') throw new ApiError('The server took too long to answer.');
    throw new ApiError("Couldn't reach the server.");
  } finally {
    clearTimeout(timer);
  }
}

export type ServerStatus = 'disabled' | 'checking' | 'waking' | 'online' | 'offline';

/**
 * Pings /api/health until it answers or `giveUpMs` passes. Reports "waking" after a few
 * seconds so the UI can say "waking up the server…" instead of hanging.
 */
export async function waitForServer(onStatus: (s: ServerStatus) => void, giveUpMs = 90_000): Promise<boolean> {
  if (!backendConfigured) {
    onStatus('disabled');
    return false;
  }
  onStatus('checking');
  const start = Date.now();
  const wakingTimer = setTimeout(() => onStatus('waking'), 3000);
  try {
    while (Date.now() - start < giveUpMs) {
      try {
        await request<{ ok: boolean }>('/api/health', { timeoutMs: 8000 });
        onStatus('online');
        return true;
      } catch {
        if (Date.now() - start > 3000) onStatus('waking');
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    onStatus('offline');
    return false;
  } finally {
    clearTimeout(wakingTimer);
  }
}

export function fetchChordShapes(): Promise<{ shapes: ChordShape[] }> {
  return request('/api/chord-shapes', { timeoutMs: 15_000 });
}

export type SongFormat = 'gp' | 'musicxml' | 'alphatex';

export type SongMeta = {
  id: string;
  title: string;
  artist: string | null;
  format: SongFormat;
  sizeBytes: number;
  createdAt: string;
};

export type SongRecord = SongMeta & { data: string; fingered: TabSong; fingeringVersion: number };

export function listSongs(): Promise<{ songs: SongMeta[] }> {
  return request('/api/songs');
}

export function getSong(id: string): Promise<{ song: SongRecord }> {
  return request(`/api/songs/${encodeURIComponent(id)}`, { timeoutMs: 15_000 });
}

export function uploadSong(input: {
  file: Blob;
  fileName: string;
  title: string;
  artist?: string;
  format: SongFormat;
  fingered: TabSong;
  fingeringVersion: number;
}): Promise<{ song: SongMeta }> {
  const form = new FormData();
  form.append('file', input.file, input.fileName);
  form.append('title', input.title);
  if (input.artist) form.append('artist', input.artist);
  form.append('format', input.format);
  form.append('fingered', JSON.stringify(input.fingered));
  form.append('fingeringVersion', String(input.fingeringVersion));
  return request('/api/songs', { method: 'POST', body: form, timeoutMs: 20_000 });
}

export function updateFingering(id: string, fingered: TabSong, fingeringVersion: number): Promise<unknown> {
  return request(`/api/songs/${encodeURIComponent(id)}/fingering`, { method: 'PUT', body: { fingered, fingeringVersion } });
}

export function deleteSong(id: string): Promise<void> {
  return request(`/api/songs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export type PracticeSession = {
  songId: string;
  startedAt: string;
  durationS: number;
  beatsCompleted: number;
  beatsTotal: number;
  tempoPct: number;
};

/** keepalive lets the request finish while the page is being closed. */
export function logSession(s: PracticeSession): Promise<unknown> {
  return request('/api/sessions', { method: 'POST', body: s, keepalive: true });
}

export type Progress = { sessions: number; totalSeconds: number; bestPct: number; lastPracticedAt: string | null };

export function getProgress(songId: string): Promise<Progress> {
  return request(`/api/songs/${encodeURIComponent(songId)}/progress`);
}
