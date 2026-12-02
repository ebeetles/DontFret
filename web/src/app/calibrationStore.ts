// Calibration persistence: 4 taps in normalized video coords (0..1, unmirrored) + guitar preset.
import type { Pt } from '../core/types';
import type { GuitarPreset } from '../core/fretboard';

export type Calibration = { taps: [Pt, Pt, Pt, Pt]; preset: GuitarPreset; mirror?: boolean };

const KEY = 'df.calibration.webcam';

function isPt(p: unknown): p is Pt {
  return !!p && typeof (p as Pt).x === 'number' && typeof (p as Pt).y === 'number';
}

export function parseCalibration(data: unknown): Calibration | null {
  const c = data as Calibration;
  if (!c || !Array.isArray(c.taps) || c.taps.length !== 4 || !c.taps.every(isPt)) return null;
  const preset = (['electric', 'acoustic', 'classical'] as const).includes(c.preset) ? c.preset : 'electric';
  return { taps: c.taps, preset, mirror: c.mirror };
}

/** The demo clip's strum times (seconds into the clip, one per beat, in order), if listed. */
export function parseStrums(data: unknown): number[] | null {
  const s = (data as { strums?: unknown } | null)?.strums;
  if (!Array.isArray(s) || !s.length || !s.every((t) => typeof t === 'number' && t >= 0)) return null;
  return [...s].sort((a, b) => a - b);
}

export function loadCalibration(): Calibration | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseCalibration(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Calibration): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // Private mode: the calibration just won't survive a reload.
  }
}

export function clearCalibration(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
