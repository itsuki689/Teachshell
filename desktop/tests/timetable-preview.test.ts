import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { emptyLibrary } from '../shared/model.ts';
import { Repository } from '../electron/services/storage/repository.ts';
import { courseDirectory } from '../electron/services/filesystem/paths.ts';
import {
  cancelTimetableOccurrence,
  importUndergraduateTimetable,
  readTimetableTerms,
  rescheduleTimetableOccurrence,
  updateTimetableSettings,
} from '../electron/services/course/timetable.ts';
import { previewTimetableImport } from '../electron/services/course/timetable-preview.ts';
import sample from '../../Resources/Timetable/Sample-undergraduate.json' with { type: 'json' };

test('preview reflects effective same-term edits, unmatched exceptions and deduplication without writing', () => {
  const state = emptyLibrary();
  const { termID } = importUndergraduateTimetable(state, sample);
  updateTimetableSettings(state, termID, { weekOneMonday: '2026-09-07T00:00:00+08:00' });
  const [monday, wednesday] = readTimetableTerms(state)[0].meetings;
  cancelTimetableOccurrence(state, termID, monday.id, '2026-09-07');
  rescheduleTimetableOccurrence(state, termID, wednesday.id, '2026-09-09', {
    date: '2026-09-10',
    startSection: 7,
    sectionCount: 1,
    classroom: '103',
  });
  const before = structuredClone(state);
  const identical = previewTimetableImport(state, sample);
  assert.match(identical.detail, /移除 0 个时段，调整 0 个，新增 0 个/);
  assert.doesNotMatch(identical.detail, /无法匹配/);
  assert.doesNotMatch(identical.detail, /撤销/);
  const revised = { ...sample.courses[0], classroom: '新教室' };
  const preview = previewTimetableImport(state, { ...sample, courses: [revised, revised] });
  assert.ok(preview.replacing);
  assert.match(preview.message, /替换.*示例/);
  assert.match(preview.detail, /移除 5 个时段，调整 1 个，新增 0 个/);
  assert.match(preview.detail, /保留 1 条停课、1 条调课记录/);
  assert.match(preview.detail, /0 条停课、1 条调课无法匹配/);
  assert.match(preview.detail, /高等数学 A/);
  assert.match(preview.detail, /教室变更/);
  assert.match(preview.detail, /撤销只还原课表，保留课程目录、资料和计划/);
  assert.match(preview.detail, /演示课表/);
  const fewerWeeks = previewTimetableImport(state, {
    ...sample,
    courses: [{ ...revised, weeks: [2] }],
  });
  assert.match(fewerWeeks.detail, /1 条停课、1 条调课无法匹配/);
  assert.throws(() => previewTimetableImport(state, { ...sample, courses: [] }), /没有可导入/);
  assert.deepEqual(state, before);
});

test('undoing a replacement restores the exact term, retains new course data and survives no-op reimports', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-timetable-undo-'));
  const repo = await Repository.open(path.join(dir, 'Library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const { summary, snapshot } = await repo.importTimetable(sample);
  assert.ok(snapshot.canUndoTimetable);
  const firstUndo = await repo.undoTimetableChange();
  assert.deepEqual(firstUndo.state.timetableTerms, []);
  assert.deepEqual(firstUndo.state.courses, snapshot.state.courses);
  assert.equal(firstUndo.canUndoTimetable, false);
  const again = await repo.importTimetable(sample);
  assert.equal(again.summary.coursesCreated, 0);
  const termID = again.summary.termID;
  assert.notEqual(termID, summary.termID);
  await repo.saveTimetableSettings(termID, { weekOneMonday: '2026-09-07T00:00:00+08:00' });
  const [monday, wednesday] = readTimetableTerms(repo.state)[0].meetings;
  await repo.cancelTimetableClass(termID, monday.id, '2026-09-07');
  await repo.rescheduleTimetableClass(termID, wednesday.id, '2026-09-09', {
    date: '2026-09-10',
    startSection: 7,
    sectionCount: 1,
    classroom: '103',
  });
  const before = repo.state.timetableTerms;
  const replacement = {
    ...sample,
    courses: [{ ...sample.courses[0], name: '新增课程', class_number: 'ADDED' }],
  };
  // A preview or another reader can observe the last committed undo state
  // while the repository is staging a change. A denied commit must retain it.
  async function denyCommit(action: () => Promise<unknown>) {
    let checked = false;
    const prior = repo.revision;
    await assert.rejects(
      repo.withRevisionGuard(() => {
        assert.equal(repo.snapshot().canUndoTimetable, true);
        if (checked) throw new Error('commit cancelled');
        checked = true;
      }, action),
      /commit cancelled/,
    );
    assert.equal(repo.revision, prior);
    assert.equal(repo.snapshot().canUndoTimetable, true);
  }
  await denyCommit(() => repo.importTimetable(replacement));
  const imported = await repo.importTimetable(replacement);
  assert.equal(imported.summary.coursesCreated, 1);
  assert.ok(imported.snapshot.canUndoTimetable);
  const same = await repo.importTimetable(replacement);
  assert.equal(same.snapshot.revision, imported.snapshot.revision);
  const source = path.join(dir, '笔记.txt');
  await fs.writeFile(source, '保留内容');
  const courseID = repo.state.courses.find((c) => c.name === '新增课程')!.id;
  await repo.importFiles([source], { courseID });
  await repo.savePlan({ courseID, title: '随堂任务' });
  const retained = repo.state;
  await denyCommit(() => repo.undoTimetableChange());
  const restored = await repo.undoTimetableChange();
  assert.deepEqual(restored.state.timetableTerms, before);
  assert.deepEqual(restored.state.courses, retained.courses);
  assert.deepEqual(restored.state.tasks, retained.tasks);
  assert.deepEqual(restored.state.materials, retained.materials);
  assert.equal(
    await fs.readFile(await repo.resolveMaterial(retained.materials[0].id), 'utf8'),
    '保留内容',
  );
  assert.equal(restored.canUndoTimetable, false);
  await assert.rejects(repo.undoTimetableChange(), /无法撤销/);
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(repo.root, 'library.json'), 'utf8')).timetableTerms,
    before,
  );
});

test('local timetable IPC commits only confirmed preview data in the same workspace revision', async (t) => {
  const electron = 'data:text/javascript,export const dialog = {}, ipcMain = {};';
  const hook = registerHooks({
    resolve(id, context, next) {
      return id === 'electron' ? { url: electron, shortCircuit: true } : next(id, context);
    },
  });
  t.after(() => hook.deregister());
  const { dialog, ipcMain } = await import(electron);
  const { createIPCContext } = await import('../electron/main/ipc/context.ts');
  const { registerCourseIPC } = await import('../electron/main/ipc/courses.ts');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-timetable-confirm-'));
  const repo = await Repository.open(path.join(dir, 'Library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const frame = { url: 'file:///app/index.html' };
  const sender = { id: 1, mainFrame: frame };
  const context = createIPCContext({ webContents: sender } as BrowserWindow, frame.url, {
    getRepository: () => repo,
    isUnavailable: () => false,
  });
  let handler!: (event: unknown, id?: string) => Promise<unknown>;
  ipcMain.handle = (key: string, fn: typeof handler) => {
    if (key === 'teachshelf:importTimetable') handler = fn;
  };
  registerCourseIPC(context, async () => {
    throw new Error('学校插件未授权');
  });
  const invoke = (id?: string) => handler({ sender, senderFrame: frame }, id);
  await assert.rejects(invoke('A4F32200-97BA-4DD7-A1CB-000000000001'), /学校插件未授权/);
  const file = path.join(dir, 'fixture.json');
  const index = path.join(repo.root, 'library.json');
  const before = await fs.readFile(index, 'utf8');
  await fs.writeFile(file, JSON.stringify(sample));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  dialog.showMessageBox = async (_window: unknown, options: MessageBoxOptions) => {
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    assert.match(options.detail!, /6 个时段，将新建 5 门课程/);
    assert.match(options.detail!, /先取消随后打开的学期设置/);
    return { response: 0 };
  };
  assert.equal(await invoke(), null);
  assert.equal(await fs.readFile(index, 'utf8'), before);
  assert.equal(repo.state.courses.length, 0);

  // Simulate another editor committing while the native preview is open.
  const shown = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<{ response: number }>();
  dialog.showMessageBox = () => {
    shown.resolve();
    return answer.promise;
  };
  const pending = invoke();
  await shown.promise;
  await repo.createCourse({ name: '其他课程' });
  const snapshots = t.mock.method(repo, 'snapshot');
  answer.resolve({ response: 1 });
  await assert.rejects(pending, /资料库已变化/);
  assert.equal(snapshots.mock.callCount(), 0, 'revision checks should not materialize a snapshot');
  snapshots.mock.restore();
  assert.equal(repo.state.timetableTerms.length, 0);
  assert.equal(repo.state.courses.length, 1);

  // A move *before* preview is part of its baseline, not a concurrent change.
  const course = repo.state.courses[0];
  await fs.rename(
    path.join(repo.root, courseDirectory(course)),
    path.join(repo.root, 'files', '已改名 [' + course.id + ']'),
  );
  dialog.showMessageBox = async () => {
    assert.equal(repo.state.courses[0].name, '已改名');
    await fs.writeFile(file, JSON.stringify({ ...sample, courses: sample.courses.slice(0, 1) }));
    return { response: 1 };
  };
  await invoke();
  assert.equal(readTimetableTerms(repo.state)[0].meetings.length, 6);
  dialog.showMessageBox = async (_window: unknown, options: MessageBoxOptions) => {
    assert.equal(options.type, 'warning');
    assert.match(options.detail!, /移除 5 个时段/);
    return { response: 0 };
  };
  const original = await fs.readFile(index, 'utf8');
  assert.equal(await invoke(), null);
  assert.equal(await fs.readFile(index, 'utf8'), original);
});
