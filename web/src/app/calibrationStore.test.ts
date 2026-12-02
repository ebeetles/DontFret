import { describe, expect, it } from 'vitest';
import { parseCalibration, parseStrums } from './calibrationStore';

const taps = [{ x: 0.1, y: 0.5 }, { x: 0.1, y: 0.4 }, { x: 0.9, y: 0.6 }, { x: 0.9, y: 0.3 }];

describe('demo clip metadata', () => {
  it('reads the calibration and the strum times', () => {
    const raw = { taps, preset: 'acoustic', strums: [5.1, 2.9] };
    expect(parseCalibration(raw)?.preset).toBe('acoustic');
    expect(parseStrums(raw)).toEqual([2.9, 5.1]);
  });
  it('has no strums when they are missing or malformed', () => {
    expect(parseStrums({ taps })).toBeNull();
    expect(parseStrums({ taps, strums: [] })).toBeNull();
    expect(parseStrums({ taps, strums: [1, 'two'] })).toBeNull();
    expect(parseStrums(null)).toBeNull();
  });
});
