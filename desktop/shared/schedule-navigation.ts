/** Accumulate precision wheel deltas. The caller uses Electron gesture phases when
 * available, with a 100 ms idle fallback for input sources without native phases. */
export class ScheduleGesture {
  x = 0;
  y = 0;
  axis: 'x' | 'y' | undefined;
  samples: { time: number; x: number }[] = [];
  count = 0;
  feed(dx: number, dy: number, time: number) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return this.axis;
    this.count++;
    this.x -= dx * 1.4;
    this.y -= dy;
    if (!this.axis) {
      if (Math.abs(this.x / 1.4) >= 8 && Math.abs(this.x / 1.4) > Math.abs(this.y) * 1.4)
        this.axis = 'x';
      else if (Math.abs(this.y) >= 8 && Math.abs(this.y) > Math.abs(this.x / 1.4) * 1.4)
        this.axis = 'y';
    }
    this.recordSpeed(time, -dx * 1.4);
    return this.axis;
  }
  private recordSpeed(time: number, delta: number) {
    const last = this.samples.at(-1);
    if (!Number.isFinite(time) || time < 0 || (last && time < last.time)) {
      this.samples = [];
      return;
    }
    // A coalesced tail and its release can share a timestamp. Keep the contact
    // history and update its final position instead of erasing the flick speed.
    if (last && time === last.time) {
      last.x = this.x;
      return;
    }
    if (!last || time - last.time > 160)
      this.samples = [{ time: time - 1000 / 60, x: this.x - delta }];
    this.samples.push({ time, x: this.x });
    // Keep one sample before the recent 100 ms, matching the native flick estimator.
    while (
      this.samples.length > 2 &&
      (this.samples[1].time < time - 100 || this.samples.length > 32)
    )
      this.samples.shift();
  }
  release(time: number) {
    this.recordSpeed(time, 0);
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
  destination(width: number, baseTranslation = 0) {
    return this.axis === 'x'
      ? weekSwipeDestination(baseTranslation + this.x, this.velocity(), width)
      : 0;
  }
}
export function weekSwipeDestination(displacement: number, velocity: number, width: number) {
  if (![displacement, velocity, width].every(Number.isFinite) || width <= 0) return 0;
  const projected = displacement + Math.max(-3000, Math.min(3000, velocity)) * 0.18;
  return Math.abs(displacement) >= Math.min(24, width * 0.08) &&
    Math.abs(projected) >= width * 0.28 &&
    projected * displacement > 0
    ? displacement < 0
      ? 1
      : -1
    : 0;
}
export function weekDragTranslation(
  displacement: number,
  width: number,
  before = true,
  after = true,
) {
  if (![displacement, width].every(Number.isFinite) || width <= 0) return 0;
  if (displacement < 0 ? !after : !before)
    return Math.sign(displacement) * Math.min(56, Math.abs(displacement) * 0.18);
  return Math.max(-width, Math.min(width, displacement));
}
export function weekSettleDuration(distance: number, velocity: number, width: number) {
  return Math.max(
    120,
    Math.min(300, (Math.abs(distance) / Math.max(Math.abs(velocity), width * 3)) * 1000),
  );
}
