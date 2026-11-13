import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  defaultCursor,
  cursorSettings,
  cursorReading,
  validateCursor,
} from '../shared/schedule-cursor.ts';
import { validateAppearancePatch } from '../shared/appearance.ts';
import { Repository } from '../electron/services/storage/repository.ts';
test('native cursor defaults, minute wire compatibility, Shanghai day boundary and launch snapshot', () => {
  assert.deepEqual(cursorSettings(undefined), defaultCursor);
  const launch = Date.parse('2026-11-13T15:59:58Z'),
    now = Date.parse('2026-11-13T16:01:49Z');
  assert.deepEqual(cursorReading(now, launch, 'tenMinutes'), {
    ms: now - 49000,
    day: '2026-11-14',
    minute: 1,
    label: '00:01',
  });
  assert.equal(cursorReading(now, launch, 'onLaunch').day, '2026-11-13');
  assert.equal(cursorReading(now, launch, 'onLaunch').minute, 1439 + 58 / 60);
});
test('cursor mutation rejects unknown fields, malformed/oversized images and invalid controls', () => {
  for (const patch of [
    { style: 'bad' },
    { refresh: 'everyMinute' },
    { colorHex: 'url(x)' },
    { extra: true },
    { avatarPNG: '<svg/>' },
    { avatarPNG: Buffer.alloc(131073).toString('base64') },
  ])
    assert.throws(() => validateCursor({ ...defaultCursor, ...patch }));
  for (const key of ['showCourseSelectionEffect', 'animateWeekNavigation'])
    assert.throws(() => validateAppearancePatch({ [key]: 'yes' }));
});
test('native cursor and motion preferences survive save, unrelated mutations and reopen without data loss', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cursor-'));
  let repo = await Repository.open(root, { create: true });
  try {
    const settings = {
      ...defaultCursor,
      style: 'avatar' as const,
      colorHex: '#abc123',
      avatarPNG:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX2kAAAAASUVORK5CYII=',
    };
    await repo.saveAppearance({
      scheduleCursor: settings,
      showCourseSelectionEffect: false,
      animateWeekNavigation: false,
    });
    await repo.createCourse({ name: '兼容课程' });
    await repo.close();
    repo = await Repository.open(root);
    assert.deepEqual(repo.snapshot().state.scheduleCursor, { ...settings, colorHex: '#ABC123' });
    assert.equal(repo.snapshot().state.animateWeekNavigation, false);
    assert.equal(repo.snapshot().state.showCourseSelectionEffect, false);
  } finally {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
