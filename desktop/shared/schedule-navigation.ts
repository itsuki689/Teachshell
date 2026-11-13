/** Chromium has wheel deltas, but no AppKit gesture phase. End a precision gesture
 * after 100 ms without deltas; line/page mouse wheels always remain ordinary scroll. */
export class ScheduleGesture {
  x = 0;
  y = 0;
  axis: 'x' | 'y' | undefined;
  samples: { time: number; x: number }[] = [];
  count = 0;
  feed(dx: number, dy: number, time: number) {
    this.count++;
    this.x -= dx * 1.4;
    this.y -= dy;
    if (!this.axis) {
      if (Math.abs(this.x / 1.4) >= 8 && Math.abs(this.x / 1.4) > Math.abs(this.y) * 1.4)
        this.axis = 'x';
      else if (Math.abs(this.y) >= 8 && Math.abs(this.y) > Math.abs(this.x / 1.4) * 1.4)
        this.axis = 'y';
    }
    this.samples.push({ time, x: this.x });
    this.samples = this.samples.filter((s) => time - s.time <= 100).slice(-32);
    return this.axis;
  }
  velocity() {
    const first = this.samples[0],
      last = this.samples.at(-1);
    return !first || !last || first === last
      ? 0
      : Math.max(
          -3000,
          Math.min(3000, ((last.x - first.x) / Math.max(1, last.time - first.time)) * 1000),
        );
  }
  destination(width: number) {
    const x = Math.max(-width, Math.min(width, this.x)),
      projected = x + this.velocity() * 0.18;
    return Math.abs(x) >= Math.max(24, width * 0.08) &&
      Math.abs(projected) >= width * 0.28 &&
      Math.sign(x) === Math.sign(projected)
      ? x < 0
        ? 1
        : -1
      : 0;
  }
}
export function weekSettleDuration(distance: number, velocity: number, width: number) {
  return Math.max(
    120,
    Math.min(300, (Math.abs(distance) / Math.max(Math.abs(velocity), width * 3)) * 1000),
  );
}
