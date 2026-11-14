import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Repository } from '../electron/services/storage/repository.ts';
import {
  undergraduateSectionTimes,
  inferWeekOneMonday,
  shanghaiDayKey,
} from '../shared/timetable.ts';

test('undergraduate defaults and academic reference use native 11-section Shanghai times', () => {
  assert.deepEqual(
    undergraduateSectionTimes.map((t) => [t.section, t.startMinute, t.endMinute]),
    [
      [1, 480, 530],
      [2, 540, 590],
      [3, 610, 660],
      [4, 670, 720],
      [5, 840, 890],
      [6, 900, 950],
      [7, 970, 1020],
      [8, 1030, 1080],
      [9, 1110, 1160],
      [10, 1170, 1220],
      [11, 1230, 1280],
    ],
  );
  assert.equal(shanghaiDayKey(inferWeekOneMonday('2026-09-20T23:59:59+08:00', 2)!), '2026-09-07');
  assert.equal(inferWeekOneMonday('2026-09-20T00:00:00+08:00', 61), undefined);
});

test('a freshly created course remains revision-stable for the next guarded operation', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-course-guard-'));
  const repo = await Repository.open(root, { create: true });
  try {
    const created = await repo.createCourse({ name: '新建后立即操作' });
    assert.equal(created.state.courses[0].materialRootName, '资料');
    assert.equal((await repo.sync()).revision, created.revision);
    await repo.withMutationGuard(
      () => assert.equal(repo.snapshot().revision, created.revision),
      () => repo.savePlan({ title: '首次 guarded 操作', courseID: created.state.courses[0].id }),
    );
    assert.equal(repo.state.tasks.length, 1);
  } finally {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('fresh timetable imports keep their revision when saving the initial semester settings', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-import-guard-'));
  const repo = await Repository.open(root, { create: true });
  try {
    const sample = JSON.parse(
      await fs.readFile(
        new URL('../../Resources/Timetable/Sample-undergraduate.json', import.meta.url),
        'utf8',
      ),
    );
    const imported = await repo.importTimetable(sample);
    assert.ok(
      imported.snapshot.state.courses.every((course) => course.materialRootName === '资料'),
    );
    const saved = await repo.withMutationGuard(
      () => assert.equal(repo.snapshot().revision, imported.snapshot.revision),
      () =>
        repo.saveTimetableSettings(imported.summary.termID, {
          weekOneMonday: '2026-09-07T00:00:00+08:00',
          weekCount: 20,
          sectionTimes: [...undergraduateSectionTimes],
        }),
    );
    assert.equal(saved.state.timetableTerms[0].sectionTimes.length, 11);
  } finally {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('removing a timetable preserves courses, files and plans; rejects stale guards and is undoable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-term-remove-'));
  let repo: Repository | undefined;
  try {
    repo = await Repository.open(root, { create: true });
    const sample = JSON.parse(
      await fs.readFile(
        new URL('../../Resources/Timetable/Sample-undergraduate.json', import.meta.url),
        'utf8',
      ),
    );
    const imported = await repo.importTimetable(sample);
    const termID = imported.summary.termID;
    const file = path.join(root, 'original.txt');
    await fs.writeFile(file, 'retained bytes');
    await repo.importFiles([file], { courseID: repo.state.courses[0].id });
    await repo.savePlan({ title: '课表移除后保留', courseID: repo.state.courses[0].id });
    const before = repo.snapshot();
    await assert.rejects(
      repo.withMutationGuard(
        () => {
          throw new Error('stale workspace');
        },
        () => repo!.deleteTimetableTerm(termID),
      ),
    );
    assert.deepEqual(repo.state.timetableTerms, before.state.timetableTerms);
    const removed = await repo.deleteTimetableTerm(termID);
    assert.deepEqual(removed.state.timetableTerms, []);
    assert.deepEqual(removed.state.courses, before.state.courses);
    assert.deepEqual(removed.state.tasks, before.state.tasks);
    assert.deepEqual(removed.state.materials, before.state.materials);
    assert.equal(
      await fs.readFile(await repo.resolveMaterial(before.state.materials[0].id), 'utf8'),
      'retained bytes',
    );
    await assert.rejects(repo.deleteTimetableTerm(termID), /不存在/);
    assert.equal(repo.snapshot().canUndoTimetable, true);
    await repo.undoTimetableChange();
    assert.deepEqual(repo.state.timetableTerms, before.state.timetableTerms);
    await repo.deleteTimetableTerm(termID);
    await repo.close();
    repo = await Repository.open(root);
    assert.equal(repo.state.timetableTerms.length, 0);
    assert.deepEqual(repo.state.tasks, before.state.tasks);
  } finally {
    await repo?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
