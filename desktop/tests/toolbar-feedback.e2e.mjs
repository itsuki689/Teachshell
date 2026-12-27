/** Browser plugin not available. Real Electron clicks and animation observations; isolated data only. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { dateMs } from '../shared/model.ts';
import { jumpScheduleDate, planDateTime } from './schedule-ui.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-feedback-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR ?? os.tmpdir();
await fs.mkdir(evidence, { recursive: true });
const initial = await Repository.open(path.join(root, 'library'), { create: true });
await initial.createCourse({ name: '按钮交互验收课程' });
await initial.close();
const alternate = await Repository.open(path.join(root, 'alternate'), { create: true });
await alternate.close();
let app, page;
async function refreshed() {
  await page.waitForFunction(
    () =>
      document.querySelector('[data-toolbar-action=update]')?.getAttribute('aria-busy') === 'false',
  );
}
async function heldSync() {
  for (let n = 0; n < 200; n++) {
    if (await app.evaluate(() => !!globalThis.feedbackRelease)) return;
    await page.waitForTimeout(20);
  }
  throw Error('Refresh did not invoke the real filesystem sync');
}
const steps = [],
  errors = [];
const button = (action) => page.locator(`[data-toolbar-action="${action}"]`);
const art = (action) => page.locator(`[data-toolbar-artwork="${action}"]`);
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function check(name, run) {
  await run();
  steps.push(name);
  console.log('PASS', name);
}
async function closeDialog(title) {
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await dialog
    .locator(':scope > header')
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await dialog.waitFor({ state: 'hidden' });
}
async function records(action) {
  return page.evaluate(
    (action) => window.feedbackAnimations.filter((a) => a.action === action),
    action,
  );
}
async function edgeClick(action) {
  const box = await button(action).boundingBox();
  assert.equal(box.width, 36);
  assert.equal(box.height, 36);
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
}
async function openLibrary(target) {
  await app.evaluate(({ dialog }, target) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
  }, target);
  await page.evaluate(() => window.teachshelf.openLibrary());
}
async function settledCreate() {
  await page.waitForFunction(
    () =>
      !document
        .querySelector('[data-toolbar-artwork=create]')
        .getAnimations()
        .some((a) => a.playState === 'running'),
  );
}
async function checkDarkCapsule(mode) {
  await page.waitForFunction(
    () => !document.querySelector('[data-toolbar-action=create]').disabled,
  );
  await page.mouse.move(10, 40);
  const box = await page.locator('.workspace-shortcuts').boundingBox();
  assert.equal(box.width, 5 * 36);
  assert.equal(box.height, 36);
  const png = await page.screenshot({
    path: path.join(evidence, 'toolbar-capsule-' + mode + '.png'),
    scale: 'css',
    clip: { x: box.x - 8, y: box.y - 6, width: box.width + 16, height: box.height + 12 },
  });
  // Sample the actual surface between icons. Individual hover circles must not pass.
  const { outside, corner, inside, top, bottom } = await app.evaluate(
    ({ nativeImage }, encoded) => {
      const image = nativeImage.createFromBuffer(Buffer.from(encoded, 'base64'));
      const pixels = image.toBitmap();
      const brightness = (x, y) => {
        const offset = (y * image.getSize().width + x) * 4;
        return (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / 3;
      };
      // At fractional scales the thin rim and inset highlight may share a pixel.
      // Sum the light above the fill across each edge instead of picking a single row.
      const fill = brightness(80, 24);
      const edge = (rows) =>
        rows.reduce((sum, y) => sum + Math.max(0, brightness(80, y) - fill), 0);
      return {
        outside: brightness(3, 24),
        corner: brightness(9, 7),
        inside: [44, 80, 116, 152].map((x) => brightness(x, 24)),
        top: edge([5, 6, 7, 8]),
        bottom: edge([39, 40, 41, 42]),
      };
    },
    png.toString('base64'),
  );
  assert.ok(Math.abs(corner - outside) < 5, 'The ends of the toolbar must remain rounded');
  assert.ok(
    inside.every((value) => value > outside + 8),
    mode + ' needs a visible shared surface',
  );
  assert.ok(bottom > 3, mode + ' needs a visible outline around the capsule');
  assert.ok(top > bottom + 3, mode + ' needs an additional highlight at the top');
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
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    window.feedbackAnimations = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = original.call(this, frames, options);
      const action = this.closest('[data-toolbar-artwork]')?.getAttribute('data-toolbar-artwork');
      if (action)
        window.feedbackAnimations.push({
          action,
          frames,
          duration: animation.effect.getTiming().duration,
          part: this.getAttribute('data-icon-part'),
        });
      return animation;
    };
  });
  await app.evaluate(({ ipcMain }) => {
    const channel = 'teachshelf:sync',
      original = ipcMain._invokeHandlers.get(channel);
    globalThis.feedbackSyncCalls = 0;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (...args) => {
      globalThis.feedbackSyncCalls++;
      if (globalThis.feedbackFail) {
        globalThis.feedbackFail = false;
        throw Error('Refresh failure fixture');
      }
      const result = await original(...args);
      if (globalThis.feedbackHold) {
        globalThis.feedbackHold = false;
        await new Promise((resolve) => {
          globalThis.feedbackRelease = resolve;
        });
        globalThis.feedbackRelease = undefined;
      }
      return result;
    });
  });
  await check(
    'Application brand artwork and every toolbar hit area render without clipping or drag interception',
    async () => {
      assert.match(page.url(), /^file:.*index\.html$/);
      assert.equal(await page.title(), 'Teachshell · 课屿');
      assert.equal(
        await page.locator('vite-error-overlay, #webpack-dev-server-client-overlay').count(),
        0,
      );
      assert.equal(
        await page
          .locator('.brand-symbol[data-symbol="books-filled"]')
          .evaluate((svg) => svg.querySelectorAll('path').length > 0 && svg.getBBox().width > 0),
        true,
      );
      for (const action of ['reminders', 'update', 'settings', 'import', 'create']) {
        const box = await button(action).boundingBox();
        assert.equal(box.width, 36);
        assert.equal(box.height, 36);
        const area = await button(action).evaluate((el) =>
          getComputedStyle(el).getPropertyValue('-webkit-app-region'),
        );
        assert.equal(area, 'no-drag');
      }
      await page
        .locator('.brand')
        .screenshot({ path: path.join(evidence, 'brand-books-symbol.png') });
      await page
        .locator('.titlebar')
        .screenshot({ path: path.join(evidence, 'toolbar-feedback-light.png') });
    },
  );
  await check(
    'Settings responds to edge clicks, rotates 360 degrees and returns to the previous page',
    async () => {
      await edgeClick('settings');
      await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
      assert.equal(await button('settings').getAttribute('aria-pressed'), 'true');
      const events = await records('settings');
      assert.equal(events.length, 1);
      assert.equal(events[0].duration, 420);
      assert.equal(events[0].frames.at(-1).transform, 'rotate(360deg)');
      await edgeClick('settings');
      await page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
      assert.equal((await records('settings')).length, 2);
    },
  );
  await check(
    'Rejected settings navigation retains the draft and does not play a success animation',
    async () => {
      await edgeClick('settings');
      await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
      await page.getByLabel('模型名称', { exact: true }).fill('需要保留的草稿');
      const count = (await records('settings')).length;
      await button('settings').click();
      const confirm = page.getByRole('dialog', { name: '丢弃未保存的设置？', exact: true });
      await confirm.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal((await records('settings')).length, count);
      await button('reminders').click();
      await confirm.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal((await records('reminders')).length, 0);
      assert.equal(await button('reminders').getAttribute('aria-current'), null);
      assert.equal(
        await page.getByLabel('模型名称', { exact: true }).inputValue(),
        '需要保留的草稿',
      );
      await button('settings').click();
      await confirm.getByRole('button', { name: '丢弃修改', exact: true }).click();
      await page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
      assert.equal((await records('settings')).length, count + 1);
    },
  );
  await check(
    'Create rotates into a close mark, supports Escape and creates a persisted course',
    async () => {
      await edgeClick('create');
      await settledCreate();
      assert.deepEqual(
        await page
          .getByRole('menuitem')
          .allTextContents()
          .then((items) => items.map((s) => s.trim())),
        ['新建课程…', '新建计划…', '连接教学网站…'],
      );
      assert.equal(await button('create').getAttribute('aria-label'), '关闭新建菜单');
      assert.equal(await button('create').getAttribute('aria-expanded'), 'true');
      const matrix = await art('create').evaluate((el) => {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        return [m.a, m.b];
      });
      assert.ok(
        Math.abs(matrix[0] - Math.SQRT1_2) < 0.01 && Math.abs(matrix[1] - Math.SQRT1_2) < 0.01,
      );
      await page.screenshot({ path: path.join(evidence, 'toolbar-create-open.png') });
      await page.keyboard.press('Escape');
      await settledCreate();
      assert.equal(await button('create').getAttribute('aria-label'), '快捷新建');
      assert.equal(await button('create').evaluate((el) => el === document.activeElement), true);
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: '新建课程…', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '新建课程', exact: true });
      await editor.getByLabel('课程名称', { exact: true }).fill('由右上角新建的课程');
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      assert.ok((await snapshot()).state.courses.some((c) => c.name === '由右上角新建的课程'));
    },
  );
  await check(
    'Website shortcut opens the existing teaching tools and respects unsaved settings before entry',
    async () => {
      const openWebsite = async () => {
        await button('create').click();
        await page.getByRole('menuitem', { name: '连接教学网站…', exact: true }).click();
      };
      const website = page.getByRole('dialog', { name: '教学网站', exact: true });
      await openWebsite();
      await website.getByRole('button', { name: '打开登录窗口', exact: true }).waitFor();
      assert.equal(
        await website.getByLabel('网站类型', { exact: true }).inputValue(),
        'nju-teaching',
      );
      assert.equal(await website.getByRole('navigation', { name: '已连接网站课程' }).count(), 0);
      assert.equal(await page.getByRole('dialog').count(), 1);
      assert.equal(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
      );
      assert.equal(await page.getByRole('menu', { name: '快捷新建菜单' }).count(), 0);
      await page.screenshot({ path: path.join(evidence, 'toolbar-website-entry.png') });
      await closeDialog('教学网站');

      await button('settings').click();
      await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
      const model = page.getByLabel('模型名称', { exact: true });
      const savedModel = await model.inputValue();
      await model.fill('网站入口保留设置草稿');
      await openWebsite();
      const confirm = page.getByRole('dialog', { name: '丢弃未保存的设置？', exact: true });
      await confirm.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await website.count(), 0);
      assert.equal(await model.inputValue(), '网站入口保留设置草稿');
      await openWebsite();
      await confirm.getByRole('button', { name: '丢弃修改', exact: true }).click();
      await website.waitFor();
      assert.equal(await model.inputValue(), savedModel);
      await closeDialog('教学网站');
      await button('settings').click();
      await page.getByRole('heading', { name: '设置', exact: true }).waitFor({ state: 'hidden' });
    },
  );
  await check(
    'Import arrow animates inside its clip while the real dialog imports and preserves original bytes',
    async () => {
      const source = path.join(root, '右上角导入验证.txt');
      await fs.writeFile(source, '真实文件导入测试内容');
      await app.evaluate(({ dialog }, source) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
      }, source);
      await edgeClick('import');
      const dialog = page.getByRole('dialog', { name: '导入资料', exact: true });
      await dialog.waitFor();
      const events = await records('import');
      assert.equal(events.length, 1);
      assert.equal(events[0].duration, 400);
      assert.equal(events[0].part, 'import-arrows');
      assert.equal(events[0].frames.at(-1).transform, 'translateY(16px)');
      await dialog.getByRole('button', { name: '选择文件…', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.ok(
        (await snapshot()).state.materials.some((m) => m.originalName === '右上角导入验证.txt'),
      );
      assert.equal(await fs.readFile(source, 'utf8'), '真实文件导入测试内容');
    },
  );
  await check(
    'Refresh immediately invokes local sync once and stays busy through slow IO without any website sheet',
    async () => {
      const count = (await records('update')).length;
      const calls = await app.evaluate(() => globalThis.feedbackSyncCalls);
      await app.evaluate(() => {
        globalThis.feedbackHold = true;
      });
      await edgeClick('update');
      await heldSync();
      assert.equal(await button('update').getAttribute('aria-busy'), 'true');
      assert.equal(await button('update').isDisabled(), true);
      await page.waitForTimeout(500);
      await edgeClick('update');
      await page.locator('.brand').click();
      assert.equal(await button('update').getAttribute('aria-busy'), 'true');
      assert.equal(await app.evaluate(() => globalThis.feedbackSyncCalls), calls + 1);
      assert.equal((await records('update')).length, count + 1);
      assert.equal((await records('update')).at(-1).duration, 400);
      assert.equal(await page.getByRole('dialog').count(), 0);
      await app.evaluate(() => globalThis.feedbackRelease());
      await refreshed();
      await page.locator('.statusbar').getByText('当前页面已刷新', { exact: true }).waitFor();
      await page.getByRole('heading', { name: '由右上角新建的课程', exact: true }).waitFor();
    },
  );
  await check(
    'A refresh error is visible, releases the button and can be retried without losing the page',
    async () => {
      await app.evaluate(() => {
        globalThis.feedbackFail = true;
      });
      await button('update').click();
      await page
        .getByRole('alert')
        .getByText(/Refresh failure fixture/)
        .waitFor();
      await refreshed();
      assert.equal(await button('update').isEnabled(), true);
      await page.getByRole('button', { name: '关闭错误提示', exact: true }).click();
      await button('update').click();
      await refreshed();
      await page.locator('.statusbar').getByText('当前页面已刷新', { exact: true }).waitFor();
    },
  );
  await check(
    'Reduced motion keeps real actions and expanded-state feedback without ornamental animations',
    async () => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const count = (await records('update')).length;
      await edgeClick('update');
      await refreshed();
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal((await records('update')).length, count);
      await edgeClick('create');
      await settledCreate();
      assert.equal(
        await art('create').evaluate((el) => getComputedStyle(el).transitionProperty),
        'none',
      );
      assert.equal(await button('create').getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    },
  );
  await check(
    'Toolbar plan creation uses the selected calendar day and saves that actual date',
    async () => {
      await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
      await jumpScheduleDate(page, '2031-04-17');
      await button('create').click();
      await page.getByRole('menuitem', { name: '新建计划…', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '新建计划', exact: true });
      assert.equal(await planDateTime(editor, '开始').inputValue(), '2031-04-17T09:00');
      await editor.getByLabel('计划名称', { exact: true }).fill('沿用所选日期的计划');
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      const task = (await snapshot()).state.tasks.find((t) => t.title === '沿用所选日期的计划');
      assert.ok(task);
      assert.equal(dateMs(task.startsAt), Date.parse('2031-04-17T09:00:00+08:00'));
    },
  );
  await check(
    'An unconnected library can refresh offline without opening Moodle or changing navigation',
    async () => {
      await openLibrary(path.join(root, 'alternate'));
      await page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
      await page.context().setOffline(true);
      assert.equal((await snapshot()).state.teachingConnections.length, 0);
      assert.equal(await button('update').isEnabled(), true);
      assert.equal(await button('update').getAttribute('title'), '刷新当前页面');
      const calls = await app.evaluate(() => globalThis.feedbackSyncCalls);
      await button('update').click();
      await refreshed();
      assert.equal(await app.evaluate(() => globalThis.feedbackSyncCalls), calls + 1);
      assert.equal(await page.getByRole('dialog').count(), 0);
      await page.locator('.statusbar').getByText('当前页面已刷新', { exact: true }).waitFor();
      await page.context().setOffline(false);
    },
  );
  await check(
    'Dark minimum-size toolbar keeps the capsule rim, highlight, menu and keyboard activation',
    async () => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.locator('.day-night-toggle').click({ button: 'right' });
      await page.getByRole('menuitemradio', { name: '深色', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await checkDarkCapsule('dark');
      for (const action of ['reminders', 'update', 'settings', 'import', 'create']) {
        const box = await button(action).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= 1020);
      }
      await button('create').focus();
      await page.keyboard.press('Space');
      await settledCreate();
      const menu = page.getByRole('menu', { name: '快捷新建菜单', exact: true });
      const box = await menu.boundingBox();
      const viewport = await page.evaluate(() => [innerWidth, innerHeight]);
      assert.ok(
        box.x >= 0 && box.x + box.width <= viewport[0] && box.y + box.height <= viewport[1],
      );
      await page.screenshot({ path: path.join(evidence, 'toolbar-feedback-dark-minimum.png') });
      await page.keyboard.press('Escape');
      await button('reminders').press('Enter');
      await page.getByRole('heading', { name: '提醒', exact: true, level: 1 }).waitFor();
      assert.equal(await button('reminders').getAttribute('aria-current'), 'page');
      assert.equal((await records('reminders')).length, 0);
      assert.equal(
        await page.locator('vite-error-overlay, #webpack-dev-server-client-overlay').count(),
        0,
      );
    },
  );
  await check(
    'System appearance keeps the capsule rim and highlight across dark, high contrast and light modes',
    async () => {
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
      await page.locator('.day-night-toggle').click({ button: 'right' });
      await page.getByRole('menuitemradio', { name: '跟随系统', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'system');
      await checkDarkCapsule('system-dark');
      await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
      assert.ok(
        await page.locator('.workspace-shortcuts').evaluate((el) => {
          const style = getComputedStyle(el, '::before');
          return style.borderColor === style.color && style.boxShadow.includes('inset');
        }),
        'High contrast uses the full foreground color without removing the highlight',
      );
      await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
      const outline = await page.locator('.workspace-shortcuts').evaluate((el) => {
        const style = getComputedStyle(el, '::before');
        return [getComputedStyle(el).colorScheme, style.display, style.borderStyle];
      });
      assert.deepEqual(outline, ['light', 'block', 'solid']);
    },
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, 'toolbar-feedback-report.json'),
    JSON.stringify({ steps, errors, packaged: !!process.env.TEACHSHELF_EXECUTABLE }, null, 2),
  );
  console.log(JSON.stringify({ passed: steps.length, rendererErrors: errors.length }));
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: path.join(evidence, 'toolbar-feedback-failure.png') })
      .catch(() => {});
    await fs.writeFile(
      path.join(evidence, 'toolbar-feedback-failure.json'),
      JSON.stringify(
        await page
          .evaluate(() => ({
            focus: document.activeElement?.outerHTML,
            toolbar: document.querySelector('.workspace-shortcuts')?.outerHTML,
            status: document.querySelector('.statusbar')?.textContent,
          }))
          .catch(() => ({})),
        null,
        2,
      ),
    );
  }
  throw error;
} finally {
  if (app) {
    await app
      .evaluate(({ app, dialog }) => {
        dialog.showMessageBoxSync = () => 1;
        app.quit();
      })
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
