import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Repository } from '../electron/services/storage/repository.ts';
import { planEvents, swiftSeconds } from '../shared/plans.ts';

const id = '11111111-2222-4333-8444-000000000001';
const otherID = '11111111-2222-4333-8444-000000000002';
const start = '2026-11-09T09:00:00+08:00';
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-undo-')));
  const repo = await Repository.open(path.join(dir, 'Library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await repo.savePlan({
    id,
    title: '重复自习',
    startsAt: start,
    endsAt: '2026-11-09T10:00:00+08:00',
    deadline: '2026-11-11T23:00:00+08:00',
    isAllDay: false,
    hasExecutionTime: true,
    repeatRule: { frequency: 'weekly', interval: 1 },
  });
  return repo;
}

test('UI plan undo restores one occurrence without altering deadline or unrelated records and persists', async (t) => {
  const repo = await fixture(t),
    before = repo.state.tasks[0];
  const original = swiftSeconds('2026-11-16T09:00:00+08:00');
  await repo.setPlanOccurrenceTime(id, original, '2026-11-17', { start: 611, end: 671 });
  assert.equal(repo.snapshot().canUndoPlan, true);
  assert.equal(planEvents('2026-11-17', repo.state.tasks)[0].task.title, '重复自习');
  // Simulate an unrelated MCP restoration, which does not consume the UI undo slot.
  const unrelated = { ...before, id: otherID, title: '保留另一计划', repeatRule: undefined };
  await repo.restorePlanChanges([unrelated], []);
  await repo.createCourse({ name: '保留另一课程' });
  await repo.undoPlanChange();
  assert.deepEqual(
    repo.state.tasks.find((p) => p.id === id),
    before,
  );
  assert.equal(repo.state.tasks.find((p) => p.id === otherID)?.title, unrelated.title);
  assert.equal(repo.state.courses[0].name, '保留另一课程');
  assert.equal(repo.snapshot().canUndoPlan, false);
  await assert.rejects(() => repo.undoPlanChange(), /无法撤销/);
  await repo.close();
  const reopened = await Repository.open(repo.root);
  try {
    assert.deepEqual(
      reopened.state.tasks.find((p) => p.id === id),
      before,
    );
    assert.equal(reopened.snapshot().canUndoPlan, false);
  } finally {
    await reopened.close();
  }
});

test('future split, status, delete and quick creation each undo as one complete operation', async (t) => {
  const repo = await fixture(t),
    before = repo.state.tasks;
  await repo.savePlan({ id, title: '未来新系列' }, 'thisAndFuture', '2026-11-16T09:00:00+08:00');
  assert.equal(repo.state.tasks.length, 2);
  await repo.undoPlanChange();
  assert.deepEqual(repo.state.tasks, before);
  await repo.setPlanStatus(id, 'complete', 'thisOccurrence', '2026-11-16T09:00:00+08:00');
  await repo.undoPlanChange();
  assert.deepEqual(repo.state.tasks, before);
  await repo.deletePlan(id);
  assert.equal(repo.state.tasks.length, 0);
  await repo.undoPlanChange();
  assert.deepEqual(repo.state.tasks, before);
  await repo.createQuickPlan({
    day: '2026-11-20',
    range: { start: 540, end: 600 },
    title: '快捷安排',
    location: '',
    colorHex: '#8058A1',
  });
  assert.equal(repo.state.tasks.length, 2);
  await repo.undoPlanChange();
  assert.deepEqual(repo.state.tasks, before);
});

test('stale guards and failed commit retain the undo record, conflicting edits reject restoration', async (t) => {
  const repo = await fixture(t),
    before = repo.state.tasks[0];
  await repo.savePlan({ id, title: '编辑后' });
  const edited = repo.state.tasks[0];
  await assert.rejects(
    () =>
      repo.withMutationGuard(
        () => {
          throw new Error('stale workspace');
        },
        () => repo.undoPlanChange(),
      ),
    /stale workspace/,
  );
  assert.equal(repo.snapshot().canUndoPlan, true);
  let checks = 0;
  await assert.rejects(
    () =>
      repo.withMutationGuard(
        () => {
          if (++checks > 1) throw new Error('commit blocked');
        },
        () => repo.undoPlanChange(),
      ),
    /commit blocked/,
  );
  assert.deepEqual(repo.state.tasks[0], edited);
  assert.equal(repo.snapshot().canUndoPlan, true);
  await repo.restorePlanChanges([{ ...edited, title: '并发 MCP 编辑' }], [edited]);
  assert.equal(repo.snapshot().canUndoPlan, false);
  await assert.rejects(() => repo.undoPlanChange(), /无法撤销/);
  assert.notEqual(repo.state.tasks[0].title, before.title);
});

test('no-op and rejected edits preserve latest undo; new repository instances have no session undo', async (t) => {
  const repo = await fixture(t),
    original = repo.state.tasks[0];
  await repo.savePlan({ id, title: '已修改' });
  await repo.savePlan({ id, title: '已修改' });
  await assert.rejects(() => repo.savePlan({ id, endsAt: '2026-11-09T08:00:00+08:00' }));
  await repo.undoPlanChange();
  assert.deepEqual(repo.state.tasks[0], original);
  await repo.savePlan({ id, title: '重启前' });
  await repo.close();
  const reopened = await Repository.open(repo.root);
  try {
    assert.equal(reopened.snapshot().canUndoPlan, false);
    await assert.rejects(() => reopened.undoPlanChange(), /无法撤销/);
    assert.equal(reopened.state.tasks[0].title, '重启前');
  } finally {
    await reopened.close();
  }
});

test('read-only snapshots retain committed undo state throughout writes and publish undo atomically', async (t) => {
  const repo = await fixture(t);
  await repo.savePlan({ id, title: '第一次编辑' });
  let checks = 0;
  await repo.withMutationGuard(
    () => {
      checks++;
      const snapshot = repo.snapshot();
      assert.equal(snapshot.state.tasks[0].title, '第一次编辑');
      assert.equal(snapshot.canUndoPlan, true);
    },
    () => repo.savePlan({ id, title: '第二次编辑' }),
  );
  assert.ok(checks >= 2, 'inspection covers the final commit guard');
  checks = 0;
  await repo.withMutationGuard(
    () => {
      checks++;
      const snapshot = repo.snapshot();
      assert.equal(snapshot.state.tasks[0].title, '第二次编辑');
      assert.equal(snapshot.canUndoPlan, true);
    },
    () => repo.undoPlanChange(),
  );
  assert.ok(checks >= 2);
  assert.equal(repo.snapshot().state.tasks[0].title, '第一次编辑');
  assert.equal(repo.snapshot().canUndoPlan, false);
});
