import {
  selectScheduleMode,
  jumpScheduleDate,
  selectedScheduleDate,
  planDateTime,
} from './schedule-ui.mjs';
/** No Browser plugin is available; real packaged Electron/Playwright, temporary data only. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-native-ui-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({ name: '高等数学', colorHex: '#8058A1' });
await repo.saveAppearance({ accentColor: '#3B72B8' });
await repo.close();
const checks = [],
  errors = [];
let app, page;
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function patch(input) {
  await page.evaluate(async (input) => {
    const s = await window.teachshelf.snapshot();
    await window.teachshelf.saveAppearance(input, { root: s.root, revision: s.revision });
  }, input);
}
const panel = () => page.getByRole('dialog', { name: '当前时间游标', exact: true });
async function settle() {
  await page.waitForFunction(
    () => document.querySelector('.week-strip')?.getAnimations().length === 0,
  );
}
async function wheel(dx, dy, count = 6) {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.emit(
      'input-event',
      {},
      { type: 'gestureScrollBegin' },
    ),
  );
  await page.waitForTimeout(20);
  for (let i = 0; i < count; i++) {
    await page
      .locator('.timeline-day, .month-board, .schedule-day-view')
      .first()
      .dispatchEvent('wheel', {
        deltaX: dx,
        deltaY: dy,
        deltaMode: 0,
        bubbles: true,
        cancelable: true,
      });
    await page.waitForTimeout(18);
  }
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.emit(
      'input-event',
      {},
      { type: 'gestureScrollEnd' },
    ),
  );
  await page.waitForTimeout(140);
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
  assert.match(await page.title(), /Teachshell/);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ width: 1260, height: 800 });
    w.show();
    w.focus();
  });
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await check('Native time cursor, stable settings rows, cancel and strict IPC', async () => {
    await page.getByRole('button', { name: '本周', exact: true }).click();
    assert.equal(await page.locator('.timeline-day .schedule-time-cursor').count(), 1);
    const before = (await snapshot()).revision;
    await page.getByRole('button', { name: '当前时间游标设置', exact: true }).click();
    const save = panel().getByRole('button', { name: '保存', exact: true });
    await save.scrollIntoViewIfNeeded();
    await panel().evaluate((el) =>
      Promise.all(
        el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})),
      ),
    );
    const y = (await save.boundingBox()).y;
    await panel().getByRole('button', { name: '不显示', exact: true }).click();
    assert.ok(Math.abs((await save.boundingBox()).y - y) < 1);
    assert.equal(await page.getByLabel('游标颜色 HEX').isDisabled(), true);
    await panel().getByRole('button', { name: '头像圆框线', exact: true }).click();
    assert.ok(Math.abs((await save.boundingBox()).y - y) < 1);
    await page.getByLabel('游标颜色 HEX').fill('#oops');
    assert.equal(await save.isDisabled(), true);
    await panel().getByRole('button', { name: '细圆角线', exact: true }).click();
    await page.getByLabel('游标颜色 HEX').fill('#D95763');
    await panel().getByRole('button', { name: '取消', exact: true }).click();
    assert.equal((await snapshot()).revision, before);
    assert.equal(
      await page.evaluate(async () => {
        const s = await window.teachshelf.snapshot();
        try {
          await window.teachshelf.saveAppearance(
            { scheduleCursor: { style: 'line', colorHex: '#abcdef', refresh: 'bad' } },
            { root: s.root, revision: s.revision },
          );
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
  });
  await check('Avatar normalization, durable style and stale-dialog protection', async () => {
    const avatar = path.join(root, 'avatar.png');
    await fs.copyFile(path.join(desktop, 'build-assets/icon.png'), avatar);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, avatar);
    await page.getByRole('button', { name: '当前时间游标设置', exact: true }).click();
    await panel().getByRole('button', { name: '头像圆框线', exact: true }).click();
    await panel().getByRole('button', { name: '选择头像…', exact: true }).click();
    await page.getByAltText('游标头像').waitFor();
    await panel().getByRole('button', { name: '保存', exact: true }).click();
    await panel().waitFor({ state: 'hidden' });
    assert.equal((await snapshot()).state.scheduleCursor.style, 'avatar');
    assert.equal(await page.locator('.timeline-day .cursor-avatar img').count(), 1);
    await page.getByRole('button', { name: '当前时间游标设置', exact: true }).click();
    await patch({ showCourseBorders: false });
    await panel().getByRole('button', { name: '保存', exact: true }).click();
    await page
      .getByText(/资料库或日程已变化/)
      .first()
      .waitFor();
    assert.equal(await panel().isVisible(), true);
    await page.getByRole('button', { name: '关闭错误提示', exact: true }).click();
    await panel().getByRole('button', { name: '取消', exact: true }).click();
  });
  await check(
    'Day cursor, hidden mode, and launch timestamp survive renderer refresh',
    async () => {
      const launch = await page.evaluate(() => window.teachshelf.scheduleLaunchedAt());
      await selectScheduleMode(page, '计划日程视图');
      assert.equal(await page.locator('.schedule-day-view .schedule-time-cursor').count(), 1);
      await patch({
        scheduleCursor: { style: 'hidden', colorHex: '#D95763', refresh: 'onLaunch' },
      });
      await page.waitForFunction(
        () => !document.querySelector('.schedule-day-view .schedule-time-cursor'),
      );
      await page.reload();
      await page.waitForSelector('.app-body');
      await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
      assert.equal(await page.evaluate(() => window.teachshelf.scheduleLaunchedAt()), launch);
      await patch({
        scheduleCursor: { style: 'line', colorHex: '#D95763', refresh: 'tenMinutes' },
      });
      await selectScheduleMode(page, '查看课表');
    },
  );
  await check(
    'Rapid next/previous navigation preserves live pages and immediate dates',
    async () => {
      await jumpScheduleDate(page, '2026-11-10');
      await page.getByRole('button', { name: '下一周', exact: true }).click();
      assert.equal(await selectedScheduleDate(page), '2026-11-17');
      await page.getByRole('button', { name: '上一周', exact: true }).click();
      assert.equal(await selectedScheduleDate(page), '2026-11-10');
      await settle();
      assert.equal(await page.locator('.timeline-day').count(), 7);
      const bounds = await page.locator('.timeline-board').boundingBox(),
        clip = await page.locator('.week-viewport').boundingBox();
      assert.ok(Math.abs(bounds.x - clip.x) < 1);
      assert.equal(
        await page
          .locator('.week-neighbor')
          .evaluateAll((es) =>
            es.every((e) => e.inert && e.getAttribute('aria-hidden') === 'true'),
          ),
        true,
      );
    },
  );
  await check(
    'Precision horizontal gesture commits, short gesture returns, mouse wheel does not page',
    async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
      await wheel(36, 1, 7);
      await settle();
      assert.equal(await selectedScheduleDate(page), '2026-11-17');
      await wheel(-2, 0, 2);
      await settle();
      assert.equal(await selectedScheduleDate(page), '2026-11-17');
      await page
        .locator('.timeline-day')
        .first()
        .dispatchEvent('wheel', { deltaX: 400, deltaY: 0, deltaMode: 1, bubbles: true });
      assert.equal(await selectedScheduleDate(page), '2026-11-17');
    },
  );
  await check('Month/week/day hierarchy and modal gesture exclusion', async () => {
    await wheel(0, 20, 5);
    await page.locator('.month-board').waitFor();
    await wheel(0, -20, 5);
    await page.waitForTimeout(160);
    await page.locator('.timeline-board').waitFor();
    await wheel(0, -20, 5);
    await page.locator('.schedule-day-view').waitFor();
    await selectScheduleMode(page, '查看课表');
    await page.getByRole('button', { name: '当前时间游标设置', exact: true }).click();
    const before = await selectedScheduleDate(page);
    await wheel(40, 0, 7);
    assert.equal(await selectedScheduleDate(page), before);
    await panel().getByRole('button', { name: '取消', exact: true }).click();
  });
  await check(
    'Start-date editing preserves duration across midnight and retains end validation',
    async () => {
      await page.locator('[data-toolbar-action="create"]').click();
      await page.getByRole('menuitem', { name: '新建计划…', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '新建计划', exact: true });
      const start = planDateTime(editor, '开始');
      const end = planDateTime(editor, '结束');
      assert.match(await start.inputValue(), /T09:00$/);
      await editor.getByLabel('计划名称', { exact: true }).fill('跨日保留时长');
      assert.equal(await start.time.getAttribute('type'), 'text');
      await start.time.fill('1330');
      await start.time.press('Tab');
      assert.equal(await start.time.inputValue(), '13:30');
      assert.equal(await end.time.inputValue(), '14:30');
      await start.time.fill('24:00');
      assert.ok(await editor.getByRole('button', { name: '保存', exact: true }).isDisabled());
      await start.fill('2026-12-31T23:30');
      assert.equal(await end.inputValue(), '2027-01-01T00:30');
      await end.fill('2027-01-01T01:00');
      await start.fill('2026-10-01T08:15');
      assert.equal(await end.inputValue(), '2026-10-01T09:45');
      await end.time.fill('12:');
      const execution = editor.getByLabel('安排执行时间', { exact: true });
      await execution.uncheck();
      assert.ok(await editor.getByRole('button', { name: '保存', exact: true }).isEnabled());
      await execution.check();
      assert.equal(await end.time.inputValue(), '12:');
      await end.fill('2026-10-01T08:00');
      assert.equal(
        await editor.getByRole('button', { name: '保存', exact: true }).isDisabled(),
        true,
      );
      await end.fill('2026-10-01T09:45');
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await editor.locator('.modal-body').evaluate((el) => {
        el.scrollTop = 0;
      });
      const bounds = await editor.boundingBox();
      const save = await editor.getByRole('button', { name: '保存', exact: true }).boundingBox();
      assert.ok(save.y >= bounds.y && save.y + save.height <= bounds.y + bounds.height);
      await page.screenshot({ path: path.join(evidence, 'native-plan-editor.png') });
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      const task = (await snapshot()).state.tasks.find((t) => t.title === '跨日保留时长');
      assert.equal(task.endsAt - task.startsAt, 90 * 60);
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
      );
    },
  );
  await check(
    'Day/night artwork pauses ambient motion on reduced motion and focus loss',
    async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
      await page.waitForFunction(
        () => !document.querySelector('.day-night-art').classList.contains('motion-off'),
      );
      assert.equal(
        await page.locator('.craters').evaluate((el) => getComputedStyle(el).animationPlayState),
        'running',
      );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForFunction(() =>
        document.querySelector('.day-night-art').classList.contains('motion-off'),
      );
      assert.equal(
        await page.locator('.craters').evaluate((el) => getComputedStyle(el).animationPlayState),
        'paused',
      );
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      // Playwright forces target focus; deliver lifecycle events deterministically.
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
      await page.waitForFunction(() =>
        document.querySelector('.day-night-art').classList.contains('motion-off'),
      );
      assert.equal(
        await page.locator('.craters').evaluate((el) => getComputedStyle(el).animationPlayState),
        'paused',
      );
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
      await page.waitForFunction(
        () => !document.querySelector('.day-night-art').classList.contains('motion-off'),
      );
    },
  );
  await check('PNG camera excludes inspector and keeps selection/data unchanged', async () => {
    const before = (await snapshot()).revision;
    await page.getByRole('button', { name: '拍摄课表并复制 PNG', exact: true }).click();
    await page
      .getByText(/周课表已复制为 PNG/)
      .first()
      .waitFor();
    const size = await app.evaluate(async ({ clipboard, nativeImage }) => {
      const item = (await clipboard.read()).find((i) => i.types.includes('image/png'));
      const blob = await item.getType('image/png');
      return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize();
    });
    assert.ok(size.width > 300 && size.height > 250);
    assert.equal((await snapshot()).revision, before);
  });
  await check('Reduced motion and minimum dark layout have no overflowing controls', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: '下一周', exact: true }).click();
    await settle();
    await page.screenshot({ path: path.join(evidence, 'native-sync-light.png') });
    await patch({
      appearance: 'dark',
      animateWeekNavigation: false,
      showCourseSelectionEffect: false,
    });
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
    );
    await page.getByRole('button', { name: '当前时间游标设置', exact: true }).click();
    const b = await panel().boundingBox();
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= 1021 && b.y + b.height <= 681);
    await page.screenshot({ path: path.join(evidence, 'native-sync-dark.png') });
    await panel().getByRole('button', { name: '取消', exact: true }).click();
  });
  assert.deepEqual(errors, []);
  console.log('PASS', checks.length, 'native sync checks; evidence:', evidence);
} catch (error) {
  console.error('Renderer errors:', errors);
  if (page)
    await page.screenshot({ path: path.join(evidence, 'native-sync-failure.png') }).catch(() => {});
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
