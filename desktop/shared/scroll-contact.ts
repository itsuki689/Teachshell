/** AppKit phases describe finger contact separately from momentum. Chromium's
 * gestureScrollEnd can arrive only after that momentum has already decayed. */
export interface NativeScrollSample {
  phase: number;
  momentum: number;
  eligible: boolean;
  inverted: boolean;
  timestamp: number;
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
}
export interface ScrollContact extends NativeScrollSample {
  stage: 'begin' | 'change' | 'end' | 'cancel';
}
export class ScrollContactTracker {
  private active = false;
  reset() {
    this.active = false;
  }
  read(sample: NativeScrollSample): ScrollContact | undefined {
    if (
      !sample.eligible ||
      ![sample.timestamp, sample.x, sample.y, sample.deltaX, sample.deltaY].every(
        Number.isFinite,
      ) ||
      sample.phase & 16
    ) {
      const active = this.active;
      this.reset();
      return active ? { ...sample, stage: 'cancel', deltaX: 0, deltaY: 0 } : undefined;
    }
    if (sample.momentum) {
      const active = this.active;
      this.reset();
      return active ? { ...sample, stage: 'end', deltaX: 0, deltaY: 0 } : undefined;
    }
    const begins = !!(sample.phase & 1);
    if (begins) this.active = true;
    if (!this.active || !sample.phase) return;
    const ends = !!(sample.phase & 8);
    if (ends) this.active = false;
    // Match the reference's finger direction under either natural-scroll setting.
    const sign = sample.inverted ? -1 : 1;
    return {
      ...sample,
      stage: ends ? 'end' : begins ? 'begin' : 'change',
      deltaX: sample.deltaX * sign,
      deltaY: sample.deltaY * sign,
    };
  }
}
