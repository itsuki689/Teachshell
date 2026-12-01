import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ScheduleGesture,
  weekSettleDuration,
  weekSwipeDestination,
  weekDragTranslation,
} from '../shared/schedule-navigation.ts';
test('axis locks after dominant precision movement; velocity commits only matching substantial motion', () => {
  const g = new ScheduleGesture();
  assert.equal(g.feed(3, 3, 0), undefined);
  assert.equal(g.feed(12, 1, 16), 'x');
  g.feed(100, 40, 32);
  assert.equal(g.axis, 'x');
  assert.equal(g.destination(700), 1);
  const short = new ScheduleGesture();
  short.feed(3, 0, 0);
  short.feed(10, 0, 1);
  assert.equal(short.destination(700), 0);
  const reverse = new ScheduleGesture();
  reverse.feed(80, 0, 0);
  reverse.feed(80, 0, 100);
  reverse.feed(-100, 0, 216);
  assert.equal(reverse.destination(700), 0);
});
test('settling duration is bounded and direction/velocity safe', () => {
  assert.equal(weekSettleDuration(700, 0, 700), 300);
  assert.equal(weekSettleDuration(100, 3000, 700), 120);
  const g = new ScheduleGesture();
  for (let i = 0; i < 100; i++) g.feed(-8, 0, i * 20);
  assert.ok(g.samples.length <= 7);
  assert.equal(g.destination(700), -1);
});

test('native short flick uses a 24-point minimum, first-sample velocity and recent contact samples', () => {
  const short = new ScheduleGesture();
  short.feed(18, 0, 0);
  short.feed(18, 0, 16);
  assert.ok(Math.abs(short.x) < 80, 'short contact stays below the former width-based minimum');
  assert.equal(short.destination(1000), 1);
  short.release(20);
  assert.equal(short.destination(1000), 1);
  const single = new ScheduleGesture();
  single.feed(-18, 0, 0);
  assert.equal(single.destination(1000), -1, 'native first sample estimates a 60Hz contact');
  const slow = new ScheduleGesture();
  for (let i = 0; i < 16; i++) slow.feed(2, 0, i * 50);
  assert.equal(slow.destination(1000), 0);
  short.release(400);
  assert.equal(
    short.velocity(),
    0,
    'holding fingers still before release removes stale flick speed',
  );
  assert.equal(short.destination(1000), 0);
});
test('vertical/diagonal movement never commits a horizontal week, even with horizontal distance', () => {
  const vertical = new ScheduleGesture();
  vertical.feed(3, 20, 0);
  vertical.feed(150, 0, 16);
  assert.equal(vertical.axis, 'y');
  assert.equal(vertical.destination(700), 0);
  const diagonal = new ScheduleGesture();
  for (let i = 0; i < 10; i++) diagonal.feed(10, 10, i * 16);
  assert.equal(diagonal.axis, undefined);
  assert.equal(diagonal.destination(700), 0);
});
test('coalesced final movement and duplicate release preserve the same short flick', () => {
  const gesture = new ScheduleGesture();
  gesture.feed(15, 0, 100);
  gesture.feed(12, 0, 108);
  gesture.feed(15, 0, 108);
  const speed = gesture.velocity();
  gesture.release(108);
  gesture.release(108);
  assert.equal(gesture.velocity(), speed);
  assert.equal(gesture.destination(1000), 1);
  gesture.release(400);
  assert.equal(gesture.destination(1000), 0);
});
test('resumed presentation participates in the destination and unavailable weeks resist then return', () => {
  assert.equal(weekSwipeDestination(-30, -1500, 1000), 1);
  assert.equal(weekSwipeDestination(-30, 1500, 1000), 0);
  assert.equal(weekSwipeDestination(12, 3000, 1000), 0, 'velocity alone cannot turn a page');
  const resumed = new ScheduleGesture();
  resumed.feed(-10, 0, 0);
  resumed.feed(-10, 0, 100);
  assert.equal(resumed.destination(1000), 0);
  assert.equal(resumed.destination(1000, 300), -1);
  assert.equal(weekDragTranslation(100, 700, false, true), 18);
  assert.equal(weekDragTranslation(-400, 700, true, false), -56);
  assert.equal(weekDragTranslation(-800, 700), -700);
  assert.equal(weekSwipeDestination(NaN, 100, 700), 0);
});
