import { waitForState } from './wait-for-state.mjs';
import { jumpScheduleDate } from './schedule-ui.mjs';
/** Browser plugin not available: real Electron UI and IPC against temporary fixtures. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-undo-ui-')),
);
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, '../Resources/Timetable/Sample-undergraduate.json'), 'utf8'),
);
const imported = await repo.importTimetable(sample);
await repo.saveTimetableSettings(imported.summary.termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 20,
  sectionTimes: [{ section: 12, startMinute: 1310, endMinute: 1370 }],
});
await repo.savePlan({
  title: '撤销演示计划',
  startsAt: '2026-11-16T09:00:00+08:00',
  endsAt: '2026-11-16T10:00:00+08:00',
  hasExecutionTime: true,
  isAllDay: false,
  repeatRule: { frequency: 'weekly', interval: 1 },
});
const original = repo.state.tasks[0];
await repo.close();
const other = await Repository.open(path.join(root, 'other-library'), { create: true });
await other.close();
let app, page;
const errors = [],
  checks = [];
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function check(name, action) {
  await action();
  checks.push(name);
  console.log('PASS', name);
}
async function movePlan() {
  const card = page.locator('.timeline-event').filter({ hasText: '撤销演示计划' }).first();
  await card.click();
  await card.press('ArrowDown');
  await page.waitForFunction(() => !!document.querySelector('.timeline-event[data-start="550"]'));
}
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jumpScheduleDate(page, '2026-11-16');
  await check(
    'Moving a recurring plan exposes UI undo and restores its complete original data',
    async () => {
      assert.equal((await snapshot()).canUndoPlan, false);
      await movePlan();
      assert.equal((await snapshot()).state.tasks[0].exceptions.length, 1);
      await page.getByRole('button', { name: '撤销计划修改', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.timeline-event[data-start="540"]'));
      assert.deepEqual((await snapshot()).state.tasks[0], original);
      assert.equal((await snapshot()).canUndoPlan, false);
    },
  );
  await check(
    'List undo shares the same guarded operation; stale and wrong-library requests cannot consume it',
    async () => {
      await movePlan();
      const stale = await snapshot();
      await page.evaluate(() => window.teachshelf.createCourse({ name: '撤销应保留的课程' }));
      for (const guard of [
        { root: stale.root, revision: stale.revision },
        { root: path.join(root, 'other-library'), revision: (await snapshot()).revision },
      ]) {
        assert.equal(
          await page.evaluate(async (guard) => {
            try {
              await window.teachshelf.undoPlanChange(guard);
              return false;
            } catch {
              return true;
            }
          }, guard),
          true,
        );
        assert.equal((await snapshot()).canUndoPlan, true);
      }
      await page.getByRole('button', { name: '计划列表视图', exact: true }).click();
      await page
        .getByRole('dialog', { name: '计划列表', exact: true })
        .getByRole('button', { name: '撤销计划修改', exact: true })
        .click();
      await page
        .getByRole('dialog', { name: '计划列表', exact: true })
        .getByRole('button', { name: '撤销计划修改', exact: true })
        .waitFor({ state: 'hidden' });
      await waitForState(
        page,
        async (id) => {
          const snapshot = await window.teachshelf.snapshot();
          return (
            !snapshot.canUndoPlan &&
            snapshot.state.tasks.find((task) => task.id === id)?.exceptions.length === 0
          );
        },
        original.id,
      );
      assert.deepEqual((await snapshot()).state.tasks[0], original);
      assert.ok((await snapshot()).state.courses.some((c) => c.name === '撤销应保留的课程'));
      await page
        .getByRole('dialog', { name: '计划列表', exact: true })
        .getByRole('button', { name: '完成', exact: true })
        .click();
    },
  );
  await check(
    'Semester settings preserve stored high sections, add sections and allow undated weeks',
    async () => {
      await page.getByRole('button', { name: '学期设置', exact: true }).click();
      const panel = page.getByRole('dialog', { name: '学期设置', exact: true });
      assert.equal(await panel.getByLabel('第12节开始时间', { exact: true }).inputValue(), '21:50');
      await panel.getByRole('button', { name: '添加节次', exact: true }).click();
      await panel.getByLabel('第13节开始时间', { exact: true }).fill('23:15');
      await panel.getByLabel('第13节结束时间', { exact: true }).fill('23:45');
      await panel.getByLabel('第一周周一（北京时间）', { exact: true }).fill('');
      await page.screenshot({ path: path.join(evidence, 'semester-high-sections.png') });
      await panel.getByRole('button', { name: '保存学期设置', exact: true }).click();
      await panel.waitFor({ state: 'hidden' });
      const term = (await snapshot()).state.timetableTerms[0];
      assert.equal(term.weekOneMonday, undefined);
      assert.deepEqual(
        term.sectionTimes.map((t) => [t.section, t.startMinute, t.endMinute]),
        [
          [12, 1310, 1370],
          [13, 1395, 1425],
        ],
      );
      await page.getByRole('button', { name: '学期设置', exact: true }).click();
      assert.equal(await panel.getByLabel('第13节结束时间', { exact: true }).inputValue(), '23:45');
      await panel.getByRole('button', { name: '取消', exact: true }).click();
    },
  );
  await check(
    'Switching libraries clears session undo and rejects the previous workspace guard',
    async () => {
      const prior = await snapshot();
      await app.evaluate(
        ({ dialog }, file) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        },
        path.join(root, 'other-library'),
      );
      await page.evaluate(() => window.teachshelf.openLibrary());
      assert.notEqual((await snapshot()).root, prior.root);
      assert.equal((await snapshot()).canUndoPlan, false);
      assert.equal(
        await page.evaluate(
          async (guard) => {
            try {
              await window.teachshelf.undoPlanChange(guard);
              return false;
            } catch {
              return true;
            }
          },
          { root: prior.root, revision: prior.revision },
        ),
        true,
      );
      assert.equal((await snapshot()).state.tasks.length, 0);
    },
  );
  assert.deepEqual(errors, []);
  console.log('PASS', checks.length, 'plan undo and semester settings checks; evidence:', evidence);
} catch (error) {
  console.error('Renderer errors:', errors);
  if (page)
    await page.screenshot({ path: path.join(evidence, 'plan-undo-failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
