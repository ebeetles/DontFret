// One-Euro filter (Casiez et al. 2012): smooths jitter when the hand is still, stays
// responsive when it moves fast.

function alpha(cutoffHz: number, dtS: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtS);
}

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private t: number | null = null;

  constructor(
    private minCutoff = 1.2,
    private beta = 0.02,
    private dCutoff = 1.0,
  ) {}

  filter(value: number, timeMs: number): number {
    if (this.x === null || this.t === null || timeMs <= this.t) {
      this.x = value;
      this.t = timeMs;
      return value;
    }
    const dt = (timeMs - this.t) / 1000;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    this.t = timeMs;
    return this.x;
  }

  reset(): void {
    this.x = null;
    this.t = null;
    this.dx = 0;
  }
}

/** Smooths a 2D point stream (pixels). */
export class PointFilter {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  constructor(minCutoff?: number, beta?: number) {
    this.fx = new OneEuroFilter(minCutoff, beta);
    this.fy = new OneEuroFilter(minCutoff, beta);
  }
  filter(p: { x: number; y: number }, timeMs: number): { x: number; y: number } {
    return { x: this.fx.filter(p.x, timeMs), y: this.fy.filter(p.y, timeMs) };
  }
  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }
}
