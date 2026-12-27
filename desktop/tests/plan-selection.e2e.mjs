/** Browser plugin not available: real Electron UI, temporary fixtures and guarded IPC.
 * Flow: plan list -> mouse/keyboard/context selection -> confirmed series deletion -> one undo. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-select-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({ name: '计划多选课程', colorHex: '#8058A1' });
const courseID = repo.state.courses[0].id;
for (const [index, title] of ['甲计划', '乙重复计划', '丙计划', '丁归档计划', '戊计划'].entries()) {
  const start = `${String(9 + index).padStart(2, '0')}:00:00`,
    end = `${String(10 + index).padStart(2, '0')}:00:00`;
  await repo.savePlan({
    title,
    content: `离线模拟数据 ${index + 1}`,
    courseID,
    startsAt: `2020-11-16T${start}+08:00`,
    endsAt: `2020-11-16T${end}+08:00`,
    hasExecutionTime: true,
    isAllDay: false,
    ...(index === 1 ? { repeatRule: { frequency: 'weekly', interval: 1 } } : {}),
  });
}
const ids = repo.state.tasks.map((task) => task.id);
await repo.setPlanStatus(ids[1], 'complete', 'thisOccurrence', '2020-11-23T10:00:00+08:00');
await repo.setPlanStatus(ids[3], 'archive');
const originalTasks = structuredClone(repo.state.tasks);
const taskData = (tasks) => [...tasks].sort((a, b) => a.id.localeCompare(b.id));
assert.equal(originalTasks[1].exceptions.length, 1);
assert.ok(originalTasks[3].archivedAt != null);
await repo.close();
const other = await Repository.open(path.join(root, 'other-library'), { create: true });
await other.close();
let app, page;
const errors = [],
  checks = [];
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const row = (id) => page.locator(`[data-plan-id="${id}"]`);
const list = () => page.getByRole('listbox', { name: '计划列表', exact: true });
const menu = () => page.getByRole('menu', { name: '计划操作', exact: true });
const confirm = () => page.getByRole('dialog', { name: '删除所选计划？', exact: true });
const cancelSelection = async () => {
  const cancel = page.getByRole('button', { name: '取消选择', exact: true });
  if (await cancel.count()) await cancel.click();
};
async function check(name, action) {
  await action();
  checks.push(name);
  console.log('PASS', name);
}
async function selected(expected) {
  await page.waitForFunction((expected) => {
    const actual = [...document.querySelectorAll('.plan-row[aria-selected="true"]')]
      .map((el) => el.dataset.planId)
      .sort();
    return JSON.stringify(actual) === JSON.stringify([...expected].sort());
  }, expected);
  assert.deepEqual(
    await page
      .locator('.plan-row input:checked')
      .evaluateAll((elements) =>
        elements.map((el) => el.closest('[data-plan-id]').dataset.planId).sort(),
      ),
    [...expected].sort(),
  );
}
async function selectDate(id, modifiers = []) {
  await row(id).locator('.plan-date').first().click({ modifiers });
}
async function openList() {
  if (await page.getByRole('dialog', { name: '计划列表', exact: true }).count())
    await page
      .getByRole('dialog', { name: '计划列表', exact: true })
      .getByRole('button', { name: '完成', exact: true })
      .click();
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await page.getByRole('button', { name: '计划列表视图', exact: true }).click();
  await list().waitFor();
  assert.equal(await page.getByRole('heading', { name: '计划列表', exact: true }).count(), 1);
  await page
    .locator('.plan-list-workspace')
    .getByLabel('计划状态筛选', { exact: true })
    .selectOption('all');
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
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setBounds({ width: 1260, height: 800 });
    win.show();
    win.focus();
  });
  await openList();
  await check(
    'Plan status controls, titles and header actions fit at standard and minimum sizes',
    async () => {
      for (const mode of ['embedded', 'pending']) {
        if (mode === 'pending') {
          await page
            .getByRole('dialog', { name: '计划列表', exact: true })
            .getByRole('button', { name: '完成', exact: true })
            .click();
          await page.waitForFunction(() => !document.querySelector('.modal-backdrop'));
          await page
            .locator('.sidebar')
            .getByRole('button', { name: '待完成计划', exact: true })
            .click();
        }
        for (const width of [1260, 1020]) {
          const contentWidth = await app.evaluate(({ BrowserWindow }, width) => {
            const win = BrowserWindow.getAllWindows()[0];
            win.setBounds({ width, height: 800 });
            return win.getContentBounds().width;
          }, width);
          await page.waitForFunction((width) => innerWidth === width, contentWidth);
          const geometry = await page.locator('.plan-list-workspace').evaluate((workspace) => {
            const header = workspace.querySelector('.workspace-header');
            const list = workspace.querySelector('.plans-scroll');
            const actionLabel = document.createRange();
            actionLabel.selectNodeContents(
              workspace.querySelector('.plan-columns > span:last-child'),
            );
            const controls = [...header.querySelectorAll('button')].map((node) =>
              node.getBoundingClientRect().toJSON(),
            );
            return {
              header: header.getBoundingClientRect().toJSON(),
              controls,
              actionLabelRight: actionLabel.getBoundingClientRect().right,
              overflow: list.scrollWidth - list.clientWidth,
              rows: [...workspace.querySelectorAll('.plan-row')].map((row) => ({
                checkbox: row.querySelector('input').getBoundingClientRect().toJSON(),
                complete: row.querySelector('.complete-button').getBoundingClientRect().toJSON(),
                title: row.querySelector('.plan-content').getBoundingClientRect().toJSON(),
                columns: [...row.children].map((node) => node.getBoundingClientRect().left),
                actions: [...row.querySelectorAll('.plan-actions button')].map((node) =>
                  node.getBoundingClientRect().toJSON(),
                ),
              })),
              columns: [...workspace.querySelector('.plan-columns').children].map(
                (node) => node.getBoundingClientRect().left,
              ),
            };
          });
          assert.ok(geometry.overflow <= 1, 'Plan columns fit without horizontal clipping');
          for (const row of geometry.rows) {
            assert.ok(row.checkbox.right + 8 <= row.complete.left);
            assert.ok(
              row.complete.right + 8 <= row.title.left,
              'Completion circle never touches title',
            );
            row.columns.forEach((x, index) => assert.ok(Math.abs(x - geometry.columns[index]) < 1));
            assert.ok(
              Math.abs(row.actions.at(-1).right - geometry.actionLabelRight) <= 8,
              'Action heading aligns with the rightmost icon even when a history action is present',
            );
            row.actions.forEach((button, index, actions) => {
              assert.equal(button.top, actions[0].top, 'Row actions do not wrap at minimum width');
              if (index) assert.ok(button.left >= actions[index - 1].right);
            });
          }
          for (const button of geometry.controls) {
            assert.ok(button.left >= geometry.header.left && button.right <= geometry.header.right);
            assert.ok(button.top >= geometry.header.top && button.bottom <= geometry.header.bottom);
          }
        }
        await page.waitForFunction(() => !document.querySelector('.modal-enter-active'));
        await page.screenshot({ path: path.join(evidence, `plan-columns-${mode}-minimum.png`) });
      }
      await page.evaluate(async () => {
        const snapshot = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          { appearance: 'dark' },
          { root: snapshot.root, revision: snapshot.revision },
        );
      });
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.querySelector('.appearance-curtain'),
      );
      await page.screenshot({ path: path.join(evidence, 'pending-plans-dark.png') });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
      );
      await openList();
    },
  );
  await check(
    'List renders five base plans including a recurring exception and an archived plan',
    async () => {
      assert.equal(await page.locator('.plan-row').count(), 5);
      assert.equal(await row(ids[1]).getByText('每 1 周', { exact: true }).count(), 1);
      assert.equal(await row(ids[3]).getByText('已归档', { exact: true }).count(), 1);
      assert.equal(await page.locator('vite-error-overlay').count(), 0);
      assert.deepEqual(errors, []);
    },
  );
  await check(
    'Checkbox, command/control and shift range selection preserve plan status',
    async () => {
      const before = (await snapshot()).revision;
      await page.getByLabel('选择计划 甲计划', { exact: true }).check();
      await page.getByLabel('选择计划 乙重复计划', { exact: true }).check();
      await selected([ids[0], ids[1]]);
      await selectDate(ids[0], [mod]);
      await selected([ids[1]]);
      await selectDate(ids[2], [mod]);
      await selected([ids[1], ids[2]]);
      // Archived plans are completed and sort after the four active base plans.
      await selectDate(ids[3], ['Shift']);
      await selected(ids.slice(2));
      await cancelSelection();
      await selected([]);
      assert.equal((await snapshot()).revision, before);
      assert.deepEqual(taskData((await snapshot()).state.tasks), taskData(originalTasks));
    },
  );
  await check(
    'Keyboard range, select all and space update accessible selection and focus',
    async () => {
      await selectDate(ids[0]);
      await row(ids[0]).focus();
      await row(ids[0]).press('Shift+ArrowDown');
      await selected(ids.slice(0, 2));
      assert.equal(await row(ids[1]).evaluate((el) => el === document.activeElement), true);
      await row(ids[1]).press('Shift+ArrowDown');
      await selected(ids.slice(0, 3));
      await row(ids[2]).press('Shift+ArrowUp');
      await selected(ids.slice(0, 2));
      await list().focus();
      await list().press(`${mod}+a`);
      await selected(ids);
      await row(ids[4]).focus();
      await row(ids[4]).press('Space');
      await selected(ids.slice(0, 4));
      await cancelSelection();
    },
  );
  await check(
    'Context menu edits one plan, disables group editing and supports keyboard dismissal',
    async () => {
      await row(ids[0]).locator('.plan-date').first().click({ button: 'right' });
      await selected([ids[0]]);
      await menu().getByRole('menuitem', { name: '编辑计划', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '编辑计划', exact: true });
      await editor.waitFor();
      assert.equal(await editor.getByLabel('计划名称', { exact: true }).inputValue(), '甲计划');
      await editor.getByRole('button', { name: '取消', exact: true }).click();
      await page.getByLabel('选择计划 乙重复计划', { exact: true }).check();
      await row(ids[1]).focus();
      await row(ids[1]).press('Shift+F10');
      assert.equal(
        await menu().getByRole('menuitem', { name: '编辑计划', exact: true }).isDisabled(),
        true,
      );
      assert.equal(
        await menu()
          .getByRole('menuitem', { name: '删除所选计划', exact: true })
          .evaluate((el) => el === document.activeElement),
        true,
      );
      await page.keyboard.press('Escape');
      await menu().waitFor({ state: 'hidden' });
      assert.equal(await row(ids[1]).evaluate((el) => el === document.activeElement), true);
      await cancelSelection();
    },
  );
  await check(
    'Context delete cancellation and stale confirmation preserve complete plan data',
    async () => {
      await selectDate(ids[0]);
      await row(ids[0]).locator('.plan-date').first().click({ button: 'right' });
      await menu().getByRole('menuitem', { name: '删除所选计划', exact: true }).click();
      await confirm().getByRole('button', { name: '取消', exact: true }).click();
      await selected([ids[0]]);
      assert.deepEqual(taskData((await snapshot()).state.tasks), taskData(originalTasks));
      await page.getByRole('button', { name: '删除所选计划', exact: true }).click();
      await confirm().waitFor();
      await page.evaluate(() => window.teachshelf.createCourse({ name: '确认期间的外部修改' }));
      await confirm().getByRole('button', { name: '删除所选计划', exact: true }).click();
      await page
        .getByRole('alert')
        .filter({ hasText: /资料库.*已变化/ })
        .waitFor();
      assert.deepEqual(taskData((await snapshot()).state.tasks), taskData(originalTasks));
      assert.ok((await snapshot()).state.courses.some((c) => c.name === '确认期间的外部修改'));
      await page.getByRole('button', { name: '关闭错误提示', exact: true }).click();
      await cancelSelection();
    },
  );
  await check(
    'Keyboard batch delete removes recurring and archived plans and one undo restores both',
    async () => {
      await page.getByLabel('选择计划 乙重复计划', { exact: true }).check();
      await page.getByLabel('选择计划 丁归档计划', { exact: true }).check();
      await row(ids[1]).focus();
      await row(ids[1]).press('Delete');
      await confirm()
        .getByText(/2 项计划；重复计划将删除整组/)
        .waitFor();
      await confirm().getByRole('button', { name: '删除所选计划', exact: true }).click();
      await row(ids[1]).waitFor({ state: 'hidden' });
      await row(ids[3]).waitFor({ state: 'hidden' });
      await selected([]);
      assert.deepEqual(
        (await snapshot()).state.tasks,
        originalTasks.filter((task) => ![ids[1], ids[3]].includes(task.id)),
      );
      await page
        .locator('.plan-list-workspace')
        .getByRole('button', { name: '撤销计划修改', exact: true })
        .click();
      await row(ids[1]).waitFor();
      await row(ids[3]).waitFor();
      assert.deepEqual(taskData((await snapshot()).state.tasks), taskData(originalTasks));
      assert.equal((await snapshot()).canUndoPlan, false);
      await selected([]);
    },
  );
  await check(
    'Search, course and status changes clear selection even when a selected plan remains visible',
    async () => {
      await selectDate(ids[0]);
      await page
        .locator('.plan-list-workspace')
        .getByLabel('搜索计划', { exact: true })
        .fill('甲计划');
      await selected([]);
      await row(ids[0]).waitFor();
      await page.locator('.plan-list-workspace').getByLabel('搜索计划', { exact: true }).fill('');
      await selectDate(ids[0]);
      await page
        .locator('.plan-list-workspace')
        .getByLabel('计划课程筛选', { exact: true })
        .selectOption(courseID);
      await selected([]);
      await selectDate(ids[0]);
      await page
        .locator('.plan-list-workspace')
        .getByLabel('计划状态筛选', { exact: true })
        .selectOption('active');
      await selected([]);
      await row(ids[0]).waitFor();
      await page
        .locator('.plan-list-workspace')
        .getByLabel('计划状态筛选', { exact: true })
        .selectOption('all');
      await page
        .locator('.plan-list-workspace')
        .getByLabel('计划课程筛选', { exact: true })
        .selectOption('');
      const before = (await snapshot()).revision;
      await selectDate(ids[0]);
      const search = page.locator('.plan-list-workspace').getByLabel('搜索计划', { exact: true });
      await search.focus();
      await search.press('Delete');
      await search.press('Backspace');
      assert.equal(await confirm().count(), 0);
      assert.equal((await snapshot()).revision, before);
      assert.deepEqual(taskData((await snapshot()).state.tasks), taskData(originalTasks));
      await cancelSelection();
    },
  );
  await check(
    'Minimum light and dark windows retain selection actions and unclipped context menus',
    async () => {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.getByLabel('选择计划 乙重复计划', { exact: true }).check();
      await page.getByLabel('选择计划 丁归档计划', { exact: true }).check();
      for (const appearance of ['light', 'dark']) {
        await page.evaluate(async (appearance) => {
          const s = await window.teachshelf.snapshot();
          await window.teachshelf.saveAppearance(
            { appearance },
            { root: s.root, revision: s.revision },
          );
        }, appearance);
        await page.waitForFunction(
          (appearance) =>
            document.documentElement.dataset.theme === appearance &&
            !document.querySelector('.appearance-curtain'),
          appearance,
        );
        await row(ids[3]).locator('.plan-date').first().click({ button: 'right' });
        await menu().waitFor();
        const box = await menu().boundingBox();
        const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        assert.ok(
          box &&
            box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.width <= viewport.width &&
            box.y + box.height <= viewport.height,
        );
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const bar = await page.locator('.plan-selection-bar').boundingBox();
        assert.ok(bar && bar.y >= 0 && bar.y + bar.height <= viewport.height);
        assert.equal(await page.locator('vite-error-overlay').count(), 0);
        await page.screenshot({ path: path.join(evidence, `plan-selection-${appearance}.png`) });
        await page.keyboard.press('Escape');
      }
    },
  );
  await check('Library changes clear selection and leave the original library intact', async () => {
    const before = await snapshot();
    await app.evaluate(
      ({ dialog }, target) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
      },
      path.join(root, 'other-library'),
    );
    await page.evaluate(() => window.teachshelf.openLibrary());
    assert.notEqual((await snapshot()).root, before.root);
    await selected([]);
    assert.equal(await page.locator('.plan-selection-bar').count(), 0);
    assert.equal((await snapshot()).state.tasks.length, 0);
    const preserved = await Repository.open(path.join(root, 'library'));
    assert.deepEqual(taskData(preserved.state.tasks), taskData(originalTasks));
    await preserved.close();
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, rendererErrors: errors, evidence }));
} catch (error) {
  console.error('Renderer errors:', errors);
  await page
    ?.screenshot({ path: path.join(evidence, 'plan-selection-failure.png') })
    .catch(() => {});
  throw error;
} finally {
  await app
    ?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
    .catch(() => {});
  await app?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
}
