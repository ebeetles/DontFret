// Radix-2 FFT with cached twiddles, plus Hann-windowed magnitude spectra.

type Plan = { n: number; rev: Uint32Array; cos: Float32Array; sin: Float32Array; window: Float32Array };
const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of two, got ${n}`);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const window = new Float32Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  p = { n, rev, cos, sin, window };
  plans.set(n, p);
  return p;
}

/** In-place complex FFT of (re, im). */
export function fft(re: Float32Array, im: Float32Array): void {
  const { n, rev, cos, sin } = plan(re.length);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step];
        const wi = sin[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Hann-windowed amplitude spectrum of the last `n` samples ending at `end` in a ring buffer
 * (bins 0..n/2−1). A full-scale sine of amplitude A shows up as a peak of about A.
 */
export function magnitudeSpectrum(ring: Float32Array, end: number, n: number): Float32Array {
  const { window } = plan(n);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const len = ring.length;
  for (let i = 0; i < n; i++) re[i] = ring[(((end - n + i) % len) + len) % len] * window[i];
  fft(re, im);
  const out = new Float32Array(n / 2);
  const scale = 4 / n; // Hann coherent gain 0.5, one-sided ×2
  for (let i = 0; i < n / 2; i++) out[i] = Math.hypot(re[i], im[i]) * scale;
  return out;
}
