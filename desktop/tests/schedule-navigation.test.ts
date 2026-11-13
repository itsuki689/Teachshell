import test from 'node:test';
import assert from 'node:assert/strict';
import { ScheduleGesture, weekSettleDuration } from '../shared/schedule-navigation.ts';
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
  reverse.feed(160, 0, 0);
  reverse.feed(-80, 0, 16);
  assert.equal(reverse.destination(700), 0);
});
test('settling duration is bounded and direction/velocity safe', () => {
  assert.equal(weekSettleDuration(700, 0, 700), 300);
  assert.equal(weekSettleDuration(100, 3000, 700), 120);
  const g = new ScheduleGesture();
  for (let i = 0; i < 100; i++) g.feed(-8, 0, i * 20);
  assert.ok(g.samples.length <= 6);
  assert.equal(g.destination(700), -1);
});
