import test from 'node:test';
import assert from 'node:assert/strict';
import { revealPopup } from '../src/composables/popup-reveal.ts';

function fixture(reduced = false, connected = true) {
  const listeners = new Set<() => void>();
  const calls: {
    frames: Keyframe[];
    options: KeyframeAnimationOptions;
    cancelled: number;
    finish(): void;
  }[] = [];
  const motion = {
    matches: reduced,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  const element = {
    isConnected: connected,
    getBoundingClientRect: () => ({ height: 100 }),
    animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const call = { frames, options, cancelled: 0, finish };
      calls.push(call);
      return {
        id: '',
        finished,
        cancel() {
          call.cancelled++;
          finish();
        },
      };
    },
  };
  return {
    element: element as unknown as HTMLElement,
    motion: motion as unknown as MediaQueryList,
    calls,
    listeners,
  };
}

test('popup reveal keeps the trigger edge fixed above and below without scaling text', async () => {
  for (const openingBelow of [true, false]) {
    const { element, motion, calls, listeners } = fixture();
    const stop = revealPopup(element, openingBelow, motion);
    assert.equal(calls.length, 2);
    assert.equal(
      calls[0].frames[0].clipPath,
      openingBelow ? 'inset(0 0 90px 0 round 8px)' : 'inset(90px 0 0 0 round 8px)',
    );
    assert.equal(calls[0].frames.at(-1)?.clipPath, 'inset(0 0 0 0 round 8px)');
    assert.ok(calls.every(({ frames }) => frames.every((frame) => !('transform' in frame))));
    calls.forEach((call) => call.finish());
    await new Promise(setImmediate);
    assert.equal(listeners.size, 0);
    stop();
    assert.ok(calls.every((call) => call.cancelled === 1));
  }
});

test('reduced motion and detached popups never start compositor animations', () => {
  for (const [reduced, connected] of [
    [true, true],
    [false, false],
  ]) {
    const { element, motion, calls, listeners } = fixture(reduced, connected);
    revealPopup(element, true, motion)();
    assert.equal(calls.length, 0);
    assert.equal(listeners.size, 0);
  }
});

test('enabling reduced motion or closing mid-reveal restores the full popup and releases listeners', async () => {
  for (const cancelByPreference of [true, false]) {
    const { element, motion, calls, listeners } = fixture();
    const stop = revealPopup(element, true, motion);
    if (cancelByPreference) {
      Object.assign(motion, { matches: true });
      for (const listener of listeners) listener();
    } else stop();
    await new Promise(setImmediate);
    assert.equal(listeners.size, 0);
    assert.ok(calls.every((call) => call.cancelled === 1));
  }
});
