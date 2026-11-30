// Shape index for chord matching: server (cached in localStorage) → bundled fallback.
import { buildShapeIndex, type ChordShape, type ShapeIndex } from '../core/chordMatch';
import { COMMON_CHORDS } from '../data/commonChords';
import { fetchChordShapes } from '../api/client';

export type ShapeSource = 'server' | 'cache' | 'bundled';
export type LoadedShapes = { index: ShapeIndex; source: ShapeSource; count: number };

const CACHE_KEY = 'df.chordShapes.v1';
const CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

function readCache(): { shapes: ChordShape[]; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function bundledShapes(): LoadedShapes {
  return { index: buildShapeIndex(COMMON_CHORDS), source: 'bundled', count: COMMON_CHORDS.length };
}

/** Fast path: whatever is available right now without the network. */
export function initialShapes(): LoadedShapes {
  const cached = readCache();
  if (cached?.shapes?.length) {
    return { index: buildShapeIndex([...cached.shapes, ...COMMON_CHORDS]), source: 'cache', count: cached.shapes.length };
  }
  return bundledShapes();
}

/** Refreshes from the server when the cache is stale. Never throws. */
export async function refreshShapes(): Promise<LoadedShapes | null> {
  const cached = readCache();
  if (cached && Date.now() - cached.savedAt < CACHE_MAX_AGE_MS && cached.shapes.length) return null;
  try {
    const { shapes } = await fetchChordShapes();
    if (!shapes?.length) return null;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ shapes, savedAt: Date.now() }));
    } catch {
      // Storage full or blocked: still use them for this session.
    }
    return { index: buildShapeIndex([...shapes, ...COMMON_CHORDS]), source: 'server', count: shapes.length };
  } catch {
    return null;
  }
}
