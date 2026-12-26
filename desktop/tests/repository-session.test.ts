import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createRepositoryTools, libraryID } from '../electron/services/mcp/repository-tools.ts';
import { Repository } from '../electron/services/storage/repository.ts';

async function fixture(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-session-')));
  const repo = await Repository.open(path.join(dir, 'Library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, repo };
}

test('course, folder, material, preference and plan operations share one ordered writer', async (t) => {
  const { dir, repo } = await fixture(t);
  const courseID = randomUUID().toUpperCase();
  const folderID = randomUUID().toUpperCase();
  const source = path.join(dir, 'lesson.txt');
  await fs.writeFile(source, 'notes');
  // Enqueue dependent writes without awaiting any individual domain first.
  const [, , imported, preferences, plan] = await Promise.all([
    repo.createCourse({ id: courseID, name: '课程' }),
    repo.createFolder({ id: folderID, courseID, name: '第一章' }),
    repo.importFiles([source], { courseID, folderID }),
    repo.saveAppearance({ appearance: 'dark' }),
    repo.savePlan({ title: '练习', courseID }),
  ]);
  assert.equal(imported.imported, 1);
  assert.equal(preferences.state.materials[0].folderID, folderID);
  assert.equal(preferences.state.tasks.length, 0);
  assert.equal(plan.state.appearance, 'dark');
  assert.equal(plan.state.tasks[0].courseID, courseID);
  assert.equal(plan.canUndoPlan, true);
  const undone = await repo.undoPlanChange();
  assert.equal(undone.state.tasks.length, 0);
  assert.equal(
    await fs.readFile(await repo.resolveMaterial(undone.state.materials[0].id), 'utf8'),
    'notes',
  );
});

test('restoring the same library clears timetable, plan and MCP undo even for identical records', async (t) => {
  const { dir, repo } = await fixture(t);
  await repo.importTimetable({
    name: '秋季',
    courses: [
      {
        name: '复习',
        class_number: 'TEST1',
        teacher: '教师',
        classroom: '101',
        weeks: [1],
        week_time: 1,
        start_time: 1,
        time_count: 0,
      },
    ],
  });
  const provider = createRepositoryTools(() => repo);
  const library_id = libraryID(repo);
  const { change_id } = (await provider.execute('teachshelf_create_plan', {
    library_id,
    request_id: randomUUID(),
    fields: { title: '恢复后保留' },
  })) as { change_id: string };
  assert.ok(change_id);
  const before = repo.snapshot();
  assert.equal(before.canUndoPlan, true);
  assert.equal(before.canUndoTimetable, true);
  const backup = await repo.backup(path.join(dir, 'Backup'));
  const restored = await repo.restoreBackup(backup);
  assert.notEqual(restored.workspaceID, before.workspaceID);
  assert.equal(restored.canUndoPlan, false);
  assert.equal(restored.canUndoTimetable, false);
  await assert.rejects(repo.undoPlanChange(), /无法撤销/);
  await assert.rejects(repo.undoTimetableChange(), /无法撤销/);
  await assert.rejects(
    async () => provider.execute('teachshelf_undo_change', { library_id, change_id }),
    /过期/,
  );
  assert.equal(repo.state.tasks[0].title, '恢复后保留');
  assert.equal(repo.state.timetableTerms.length, 1);
});
