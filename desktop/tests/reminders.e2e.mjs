/** Real reminder controls against an isolated library. All notification dates are in the future. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForState } from './wait-for-state.mjs';
import { ReminderLog } from '../electron/services/reminder-delivery.ts';
import { openWorkspace } from './workspace-navigation.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-reminders-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const checks = [],
  errors = [];
let app,
  page,
  completed = false;
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
async function check(name, run) {
  await run();
  checks.push(name);
  console.log('PASS', name);
}
async function snapshot() {
  return page.evaluate(() => window.teachshelf.snapshot());
}
async function choose(label, value, within) {
  await within.getByLabel(label, { exact: true }).click();
  await page
    .locator('.choice-popup:popover-open')
    .getByRole('option', { name: value, exact: true })
    .click();
}
async function save(dialog) {
  await button('保存', dialog).click();
  await dialog.waitFor({ state: 'detached' });
}
async function capture(name) {
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-modal-exiting], .modal-enter-active') &&
      [...document.querySelectorAll('.switch > span')].every((n) =>
        n.getAnimations().every((animation) => animation.playState !== 'running'),
      ),
  );
  await page.screenshot({ path: path.join(evidence, name) });
}
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root, TEACHSHELL_TEST_NATIVE_NOTIFICATIONS: '0' },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await openWorkspace(page, '提醒');
  await page.getByRole('heading', { name: '提醒', exact: true }).waitFor();
  await page.waitForFunction(
    () => !document.querySelector('.notification-status')?.textContent.includes('正在检查通知状态'),
  );
  await check('Default rules are live, global and individual switches persist', async () => {
    assert.equal(await page.locator('.reminder-rule').count(), 3);
    await page.getByLabel('启用提醒', { exact: true }).uncheck();
    await waitForState(
      page,
      async () => (await window.teachshelf.snapshot()).state.reminders?.enabled === false,
    );
    await page.getByText('提醒已暂停，启用后将继续检查规则。', { exact: true }).waitFor();
    await page.getByLabel('启用提醒', { exact: true }).check();
    await waitForState(
      page,
      async () => (await window.teachshelf.snapshot()).state.reminders?.enabled === true,
    );
    await page.getByLabel('启用提前 30 分钟', { exact: true }).uncheck();
    await waitForState(
      page,
      async () =>
        !(await window.teachshelf.snapshot()).state.reminders.rules.find(
          (r) => r.name === '提前 30 分钟',
        ).enabled,
    );
  });
  await check(
    'A deadline-only plan follows its own rule and disappears on completion',
    async () => {
      const title = '仅截止作业';
      await page.evaluate(
        async (title) =>
          window.teachshelf.savePlan({
            title,
            hasExecutionTime: false,
            deadline: new Date(Date.now() + 86400000).toISOString(),
            deadlineIsAllDay: false,
          }),
        title,
      );
      const item = page.locator('.reminder-upcoming li').filter({ hasText: title });
      await item.getByText('将在 30 分钟后截止', { exact: true }).waitFor();
      await button('编辑截止前 30 分钟').click();
      const dialog = page.getByRole('dialog', { name: '编辑提醒规则', exact: true });
      await dialog.getByLabel('规则名称', { exact: true }).fill('截止前 60 分钟');
      await dialog.getByLabel('提前分钟', { exact: true }).fill('60');
      await save(dialog);
      await item.getByText('将在 60 分钟后截止', { exact: true }).waitFor();
      const state = (await snapshot()).state;
      assert.equal(
        state.reminders.rules.find((r) => r.name === '截止前 60 分钟').kind,
        'planDeadline',
      );
      await page.evaluate(
        (id) => window.teachshelf.setPlanStatus(id, 'complete'),
        state.tasks.find((t) => t.title === title).id,
      );
      await item.waitFor({ state: 'detached' });
    },
  );
  await check(
    'Date rule saves, lists its real upcoming notification and edits without losing other rules',
    async () => {
      await button('新建规则').click();
      const dialog = page.getByRole('dialog', { name: '新建提醒规则', exact: true });
      await dialog.getByLabel('规则名称', { exact: true }).fill('课程复习提醒');
      await choose('触发条件', '指定时间', dialog);
      const future = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .format(new Date(Date.now() + 2 * 86400000))
        .replace(' ', 'T');
      await dialog.getByLabel('首次提醒', { exact: true }).fill(future);
      await dialog.getByLabel('通知标题', { exact: true }).fill('复习数据库');
      await dialog.getByLabel('通知正文', { exact: true }).fill('完成关系代数练习');
      await save(dialog);
      await page.locator('.reminder-upcoming').getByText('复习数据库', { exact: true }).waitFor();
      const rule = (await snapshot()).state.reminders.rules.find((r) => r.name === '课程复习提醒');
      assert.equal(rule.kind, 'date');
      assert.equal(rule.repeatMinutes, 0);
      assert.equal(await page.locator('.reminder-rule').count(), 4);
      await button('编辑课程复习提醒').click();
      const edit = page.getByRole('dialog', { name: '编辑提醒规则', exact: true });
      assert.equal(await edit.getByLabel('首次提醒', { exact: true }).inputValue(), future);
      await edit.getByLabel('重复间隔', { exact: true }).fill('1440');
      await save(edit);
      assert.equal(
        (await snapshot()).state.reminders.rules.find((r) => r.id === rule.id).repeatMinutes,
        1440,
      );
      await capture('reminders-light.png');
    },
  );
  await check(
    'Python configuration is real and can be saved disabled without executing code',
    async () => {
      await button('新建规则').click();
      const dialog = page.getByRole('dialog', { name: '新建提醒规则', exact: true });
      await dialog.getByLabel('规则名称', { exact: true }).fill('条件检查');
      await choose('触发条件', 'Python 条件', dialog);
      assert.match(
        await dialog.getByLabel('Python 条件源码', { exact: true }).inputValue(),
        /context\["occurrences"\]/,
      );
      await dialog.getByLabel('启用此规则', { exact: true }).uncheck();
      await dialog
        .getByLabel('Python 条件源码', { exact: true })
        .fill('import json\nprint(json.dumps({"trigger": False}))');
      await dialog.getByLabel('检查间隔', { exact: true }).fill('120');
      await dialog.getByLabel('冷却时间', { exact: true }).fill('900');
      await capture('reminder-python-editor.png');
      await save(dialog);
      const rule = (await snapshot()).state.reminders.rules.find((r) => r.name === '条件检查');
      assert.equal(rule.kind, 'python');
      assert.equal(rule.enabled, false);
      assert.equal(rule.checkIntervalSeconds, 120);
      assert.equal(rule.cooldownSeconds, 900);
    },
  );
  await check(
    'A concurrent library update cannot be overwritten by a stale reminder editor',
    async () => {
      await button('编辑课程复习提醒').click();
      const dialog = page.getByRole('dialog', { name: '编辑提醒规则', exact: true });
      await dialog.getByLabel('规则名称', { exact: true }).fill('不应覆盖');
      await page.evaluate(async () => {
        const s = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          {
            appearance: 'dark',
            appearanceTransition: {
              isEnabled: false,
              direction: 'top',
              speed: 1,
              colorMode: 'solid',
              colorHex: '#808080',
            },
          },
          { root: s.root, revision: s.revision },
        );
      });
      await button('保存', dialog).click();
      await dialog.getByRole('alert').filter({ hasText: '资料库已变化' }).waitFor();
      assert.equal(
        (await snapshot()).state.reminders.rules.some((r) => r.name === '不应覆盖'),
        false,
      );
      await button('取消', dialog).click();
      const confirm = page.getByRole('dialog', { name: '丢弃未保存的提醒规则？', exact: true });
      const leaveStyle = await page.addStyleTag({
        content: '.modal-leave-active { transition-duration: 1s !important; }',
      });
      await button('取消', confirm).click();
      await confirm.waitFor({ state: 'detached' });
      assert.ok(await page.locator('.modal-backdrop[inert]').count());
      await button('保存', dialog).focus();
      await page.keyboard.press('Tab');
      assert.equal(
        await dialog
          .locator(':scope > header button')
          .evaluate((n) => n === document.activeElement),
        true,
        'An inert fading confirmation must not disable the editor focus trap',
      );
      await leaveStyle.evaluate((n) => n.remove());
      await button('取消', dialog).click();
      await button('丢弃修改', confirm).click();
      await dialog.waitFor({ state: 'detached' });
    },
  );
  await check(
    'Deletion cancels pending entries and the minimum dark layout remains usable',
    async () => {
      await button('删除课程复习提醒').click();
      const dialog = page.getByRole('dialog', { name: '删除提醒规则？', exact: true });
      await button('删除', dialog).click();
      await waitForState(
        page,
        async () =>
          !(await window.teachshelf.snapshot()).state.reminders.rules.some(
            (r) => r.name === '课程复习提醒',
          ),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.reminder-upcoming strong')].every(
          (n) => n.textContent !== '复习数据库',
        ),
      );
      assert.equal(
        await page.locator('.reminder-upcoming').getByText('复习数据库', { exact: true }).count(),
        0,
      );
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(
        await page.locator('.reminder-workspace').evaluate((n) => n.scrollWidth <= n.clientWidth),
      );
      await capture('reminders-dark-minimum.png');
      await button('编辑条件检查').click();
      const editor = page.getByRole('dialog', { name: '编辑提醒规则', exact: true });
      assert.equal(await editor.getByLabel('检查间隔', { exact: true }).inputValue(), '120');
      await button('取消', editor).click();
    },
  );
  await check(
    'Local dispatch history distinguishes acceptance and failure, without sending native alerts',
    async () => {
      const profile = path.join(root, 'app-data');
      assert.equal(
        path.relative(profile, await app.evaluate(({ app }) => app.getPath('userData'))),
        '',
      );
      const [owner] = await page.evaluate(() => window.teachshelf.listLibraries());
      const log = new ReminderLog(path.join(profile, 'reminder-history'));
      const item = {
        fireAt: new Date(Date.now() - 10 * 60000).toISOString(),
        deadlineAt: Date.now() + 10 * 60000,
      };
      log.begin(owner.id, { ...item, title: '课程作业' })('accepted');
      log.begin(owner.id, { ...item, title: '实验报告' })('failed', '通知权限未开启');
      await log.flush();
      await button('刷新', page.locator('.reminder-upcoming')).click();
      const history = page.locator('.reminder-history');
      await history.locator('summary').filter({ hasText: '发送失败' }).click();
      const records = history.getByRole('list', { name: '本库提醒发送记录' });
      await records.getByText('系统已受理', { exact: true }).waitFor();
      await records.getByText('通知权限未开启', { exact: true }).waitFor();
      assert.equal(await records.getByText(/补提醒/).count(), 2);
      await records.scrollIntoViewIfNeeded();
      assert.ok(await history.evaluate((n) => n.scrollWidth <= n.clientWidth));
      await capture('reminder-history-dark.png');
      const test = button('测试通知');
      if (await test.isEnabled()) {
        await test.click();
        await records.getByText('测试环境未发送', { exact: true }).waitFor();
      }
    },
  );
  assert.deepEqual(errors, []);
  completed = true;
} finally {
  await fs.writeFile(
    path.join(evidence, 'reminders-report.json'),
    JSON.stringify({ checks, errors, root }, null, 2),
  );
  if (app) {
    if (!completed) await app.evaluate(({ app }) => app.exit());
    else await app.close();
  }
}
