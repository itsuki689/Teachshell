import test from 'node:test';
import assert from 'node:assert/strict';
import { ScrollContactTracker, type NativeScrollSample } from '../shared/scroll-contact.ts';
import { ScheduleGesture } from '../shared/schedule-navigation.ts';

const sample = (patch: Partial<NativeScrollSample> = {}): NativeScrollSample => ({
  phase: 1,
  momentum: 0,
  eligible: true,
  inverted: true,
  timestamp: 1000,
  x: 500,
  y: 300,
  deltaX: -10,
  deltaY: 0,
  ...patch,
});

test('contact release precedes the complete inertia tail, preserving a short flick', () => {
  const tracker = new ScrollContactTracker(),
    gesture = new ScheduleGesture();
  for (const event of [
    sample(),
    sample({ phase: 4, timestamp: 1010 }),
    sample({ phase: 8, deltaX: 0, timestamp: 1018 }),
  ]) {
    const contact = tracker.read(event)!;
    gesture.feed(contact.deltaX, contact.deltaY, contact.timestamp);
    if (contact.stage === 'end') gesture.release(contact.timestamp);
  }
  assert.equal(gesture.destination(500), 1);
  const speed = gesture.velocity();
  for (let i = 0; i < 80; i++)
    assert.equal(
      tracker.read(
        sample({ phase: 0, momentum: i ? 4 : 1, timestamp: 1020 + i * 10, deltaX: -12 / (i + 1) }),
      ),
      undefined,
    );
  assert.equal(gesture.x, -28);
  assert.equal(gesture.velocity(), speed);
});

test('first momentum sample releases once when AppKit omits a separate end', () => {
  const tracker = new ScrollContactTracker();
  tracker.read(sample());
  const end = tracker.read(sample({ phase: 0, momentum: 1, deltaX: -100 }));
  assert.equal(end?.stage, 'end');
  assert.equal(end?.deltaX, 0);
  assert.equal(tracker.read(sample({ phase: 0, momentum: 4 })), undefined);
  assert.equal(tracker.read(sample({ phase: 8 })), undefined);
  assert.equal(tracker.read(sample())?.stage, 'begin');
});

test('both natural-scroll settings retain finger direction', () => {
  const tracker = new ScrollContactTracker();
  assert.equal(tracker.read(sample())?.deltaX, 10);
  assert.equal(tracker.read(sample({ inverted: false, deltaX: 10 }))?.deltaX, 10);
});

test('invalid, modified or cancelled input cancels without applying a delta', () => {
  for (const patch of [{ eligible: false }, { phase: 16 }, { timestamp: NaN }]) {
    const tracker = new ScrollContactTracker();
    tracker.read(sample());
    assert.equal(tracker.read(sample(patch))?.stage, 'cancel');
    assert.equal(tracker.read(sample({ phase: 4 })), undefined);
    assert.equal(tracker.read(sample({ phase: 8 })), undefined);
  }
});

test('hover, mouse wheels, post-blur changes and orphaned end cannot begin a swipe', () => {
  const tracker = new ScrollContactTracker();
  for (const phase of [0, 2, 4, 8, 32]) assert.equal(tracker.read(sample({ phase })), undefined);
  tracker.read(sample());
  tracker.reset();
  assert.equal(tracker.read(sample({ phase: 4 })), undefined);
});

test('holding fingers still before release does not retain flick speed', () => {
  const tracker = new ScrollContactTracker(),
    gesture = new ScheduleGesture();
  for (const event of [
    sample(),
    sample({ phase: 4, timestamp: 1010 }),
    sample({ phase: 8, timestamp: 1300, deltaX: 0 }),
  ]) {
    const contact = tracker.read(event)!;
    gesture.feed(contact.deltaX, contact.deltaY, contact.timestamp);
    if (contact.stage === 'end') gesture.release(contact.timestamp);
  }
  assert.equal(gesture.destination(500), 0);
});
