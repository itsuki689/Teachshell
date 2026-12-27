/** Real Chromium compositor overscroll in an isolated Electron library.
 * CDP holds a touch contact through capture and explicitly releases it. Electron 45
 * sendInputEvent(mouseWheel) does not accept phase/momentumPhase and cannot end
 * a precision contact reliably. DOM scrollTop alone cannot observe rubber banding.
 * Capture the same interior pixels before, during and after the gesture instead.
 */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { HomeworkService } from '../electron/services/resource/homework.ts';
import { defaultReminderRule } from '../shared/reminders.ts';
import { jumpScheduleDate, selectScheduleMode } from './schedule-ui.mjs';
import { openWorkspace } from './workspace-navigation.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-scroll-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
for (let i = 0; i < 24; i++)
  await repo.createCourse({
    name: `回弹课程 ${String(i + 1).padStart(2, '0')}`,
    semester: `验收学期 ${String(i + 1).padStart(2, '0')}`,
  });
const courseID = repo.state.courses[0].id;
const files = [];
for (let i = 0; i < 36; i++) {
  const file = path.join(root, `回弹资料 ${String(i + 1).padStart(2, '0')}.png`);
  // PNG has a native thumbnail on both supported desktop platforms; text-file
  // thumbnail providers vary with installed OS extensions.
  await fs.writeFile(
    file,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1cAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  files.push(file);
}
await repo.importFiles(files, { courseID, copy: true });
const homework = new HomeworkService(() => repo);
const homeworkRoot = (await homework.list(courseID)).root;
for (let i = 0; i < 30; i++)
  await fs.writeFile(
    path.join(homeworkRoot, `练习 ${String(i + 1).padStart(2, '0')}.txt`),
    'fixture',
  );
for (let i = 0; i < 28; i++) await repo.savePlan({ title: `回弹待安排 ${i + 1}`, courseID });
for (let i = 0; i < 20; i++)
  await repo.savePlan({
    title: `回弹当天安排 ${i + 1}`,
    courseID,
    startsAt: '2030-11-18T09:00:00+08:00',
    endsAt: '2030-11-18T10:00:00+08:00',
    hasExecutionTime: true,
    isAllDay: false,
  });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, 'tests/fixtures/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
await repo.updateCourse(courseID, {
  semester: repo.state.timetableTerms.find((term) => term.id === summary.termID).name,
});
await repo.saveTimetableSettings(summary.termID, {
  weekOneMonday: '2030-09-02T00:00:00+08:00',
  weekCount: 20,
});
await repo.saveReminders({
  enabled: false,
  rules: Array.from({ length: 18 }, (_, i) => ({
    ...defaultReminderRule(randomUUID(), `回弹提醒 ${i + 1}`),
    enabled: false,
  })),
});
await repo.saveAppearance({ appearance: 'light' });
await repo.close();
await fs.writeFile(
  path.join(root, 'library', '.desktop-chat.json'),
  JSON.stringify({
    version: 1,
    wire: [],
    messages: Array.from({ length: 20 }, (_, i) => ({
      id: randomUUID(),
      role: i % 2 ? 'assistant' : 'user',
      content: `回弹对话 ${i + 1}\n本地聊天历史可滚动浏览；不会连接模型或发送消息。\n第三行内容用于稳定覆盖页面。`,
      createdAt: Date.now() - (20 - i) * 1000,
    })),
  }),
);

let app, page, cdp;
const checks = [],
  errors = [],
  measurements = [];
const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const nav = (name) => openWorkspace(page, name);
async function check(name, run) {
  await run();
  checks.push(name);
  console.log('PASS', name);
}
async function frame(rect) {
  const value = await app.evaluate(async ({ BrowserWindow }, rect) => {
    const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect);
    return {
      bitmap: image.toBitmap().toString('base64'),
      png: image.toPNG().toString('base64'),
      size: image.getSize(),
    };
  }, rect);
  return { ...value, bitmap: Buffer.from(value.bitmap, 'base64') };
}
function difference(a, b) {
  assert.deepEqual(a.size, b.size, 'Compositor capture dimensions must remain stable');
  let changed = 0;
  for (let i = 0; i < a.bitmap.length; i += 4)
    if (
      Math.max(
        Math.abs(a.bitmap[i] - b.bitmap[i]),
        Math.abs(a.bitmap[i + 1] - b.bitmap[i + 1]),
        Math.abs(a.bitmap[i + 2] - b.bitmap[i + 2]),
      ) > 16
    )
      changed++;
  return changed / (a.bitmap.length / 4);
}
async function writeFrame(name, value) {
  await fs.writeFile(path.join(evidence, `scroll-${name}.png`), Buffer.from(value.png, 'base64'));
}
async function settleUI() {
  await page.waitForFunction(
    () => !document.querySelector('.modal-enter-active, [data-modal-exiting], .appearance-curtain'),
  );
  await page.waitForTimeout(320);
}
async function scrollSurface(
  selector,
  name,
  { visual = true, requireOverflow = true, insetX } = {},
) {
  const target = page.locator(selector);
  await target.waitFor({ state: 'visible' });
  await settleUI();
  const bounds = await target.boundingBox();
  assert.ok(bounds && bounds.height > 80 && bounds.width > 80, name + ': usable scrollport');
  const point = { x: bounds.x + (insetX ?? bounds.width / 2), y: bounds.y + bounds.height / 2 };
  // Exclude scrollbar, rounded corners and any fixed footer outside the scrollport.
  const rect = {
    x: Math.ceil(bounds.x + 12),
    y: Math.ceil(bounds.y + 16),
    width: Math.floor(bounds.width - 36),
    height: Math.floor(bounds.height - 32),
  };
  const chrome = await page.locator('[data-toolbar-action=settings]').boundingBox();
  assert.ok(chrome, 'A fixed toolbar control is available as a compositor reference');
  const chromeRect = {
    x: Math.ceil(chrome.x + 5),
    y: Math.ceil(chrome.y + 5),
    width: Math.floor(chrome.width - 10),
    height: Math.floor(chrome.height - 10),
  };
  const style = await target.evaluate((el) => ({
    behavior: getComputedStyle(el).overscrollBehaviorY,
    overflow: getComputedStyle(el).overflowY,
    max: el.scrollHeight - el.clientHeight,
  }));
  assert.match(style.overflow, /auto|scroll/, name + ': real scroll container');
  assert.equal(style.behavior, visual ? 'contain' : 'none', name + ': boundary policy');
  if (requireOverflow) assert.ok(style.max > 60, name + ': fixture must actually overflow');
  await page.mouse.move(8, 8);
  for (const edge of ['top', 'bottom']) {
    await target.evaluate((el, edge) => {
      el.scrollTop = edge === 'top' ? 0 : el.scrollHeight;
    }, edge);
    if (name === 'materials-covers' && ['darwin', 'win32'].includes(process.platform))
      await page.waitForFunction(() => {
        const canvas = document.querySelector('.material-canvas').getBoundingClientRect();
        return [...document.querySelectorAll('.cover-sheet')].every((sheet) => {
          const bounds = sheet.getBoundingClientRect();
          if (bounds.bottom <= canvas.top || bounds.top >= canvas.bottom) return true;
          const image = sheet.querySelector('img');
          return image?.complete && image.naturalWidth > 0;
        });
      });
    await page.waitForTimeout(140);
    const before = await target.evaluate((el) => {
      const parents = [];
      for (let parent = el.parentElement; parent; parent = parent.parentElement)
        parents.push({ x: parent.scrollLeft, y: parent.scrollTop });
      return { top: el.scrollTop, parents };
    });
    const baseline = await frame(rect);
    const fixedBaseline = await frame(chromeRect);
    const hit = await page.evaluate((point) => {
      const el = document.elementFromPoint(point.x, point.y);
      window.scrollTestTouchTarget = null;
      document.addEventListener(
        'pointerdown',
        (event) => {
          window.scrollTestTouchTarget = event.target.className;
        },
        { once: true, capture: true },
      );
      return {
        element: el?.className,
        sidebar: document.querySelector('.sidebar-shell')?.getBoundingClientRect().width,
      };
    }, point);
    let contact, fixedContact;
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...point, id: 1 }],
      });
      for (let step = 1; step <= 8; step++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: point.x, y: point.y + (edge === 'top' ? 1 : -1) * step * 20, id: 1 }],
        });
        await page.waitForTimeout(20);
      }
      // Hold contact until both captures finish. A fixed delay within a complete
      // synthesizeScrollGesture can miss the bounce on a busy remote compositor.
      await page.waitForTimeout(160);
      contact = await frame(rect);
      fixedContact = await frame(chromeRect);
    } finally {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    const peak = difference(baseline, contact);
    const chromePeak = difference(fixedBaseline, fixedContact);
    const deadline = Date.now() + 2200;
    let restored;
    do {
      await page.waitForTimeout(120);
      restored = await frame(rect);
    } while (difference(baseline, restored) > 0.003 && Date.now() < deadline);
    const residual = difference(baseline, restored);
    console.log('SCROLL HIT', name, edge, {
      point,
      hit,
      target: await page.evaluate(() => window.scrollTestTouchTarget),
      bounds: await target.boundingBox(),
    });
    await writeFrame(`${name}-${edge}-baseline`, baseline);
    await writeFrame(`${name}-${edge}-overscroll`, contact);
    await writeFrame(`${name}-${edge}-settled`, restored);
    measurements.push({ name, edge, peak, residual, chromePeak });
    console.log('VISUAL', name, edge, { peak, residual, chromePeak });
    assert.ok(chromePeak <= 0.01, `${name} ${edge}: the fixed toolbar must not rebound`);
    if (visual && process.platform === 'darwin')
      assert.ok(peak > 0.006, `${name} ${edge}: no visible native overscroll (${peak})`);
    else assert.ok(peak <= 0.003, `${name} ${edge}: reduced motion must suppress bounce`);
    assert.ok(residual <= 0.003, `${name} ${edge}: content did not return to its original pixels`);
    const after = await target.evaluate((el) => {
      const parents = [];
      for (let parent = el.parentElement; parent; parent = parent.parentElement)
        parents.push({ x: parent.scrollLeft, y: parent.scrollTop });
      return { top: el.scrollTop, parents };
    });
    assert.ok(Math.abs(after.top - before.top) <= 1, `${name} ${edge}: logical scroll position`);
    assert.deepEqual(after.parents, before.parents, `${name} ${edge}: parent scroll isolation`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
}

try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: [
      ...(process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop]),
      ...(process.env.TEACHSHELF_TEST_SCALE
        ? [`--force-device-scale-factor=${process.env.TEACHSHELF_TEST_SCALE}`]
        : []),
      // NSArgumentDomain applies only to this test process. Hosted Mac desktops
      // have no trackpad; make the enabled-bounce fixture explicit without
      // changing the machine's preferences. Reduced motion is verified below.
      ...(process.platform === 'darwin'
        ? ['-NSScrollViewRubberbanding', 'YES', '-AppleShowScrollBars', 'WhenScrolling']
        : []),
    ],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setBounds({ width: 1260, height: 680 });
    window.show();
    window.focus();
  });
  console.log(
    'SCROLL ENV',
    await app.evaluate(({ systemPreferences, screen, BrowserWindow }) => ({
      platform: process.platform,
      display: screen.getPrimaryDisplay().workAreaSize,
      window: BrowserWindow.getAllWindows()[0].getContentBounds(),
      animation: systemPreferences.getAnimationSettings(),
      scrollbars:
        process.platform === 'darwin'
          ? systemPreferences.getUserDefault('AppleShowScrollBars', 'string')
          : undefined,
      rubberbanding:
        process.platform === 'darwin'
          ? systemPreferences.getUserDefault('NSScrollViewRubberbanding', 'boolean')
          : undefined,
    })),
  );
  cdp = await page.context().newCDPSession(page);
  console.log('PIXEL RATIO', await page.evaluate(() => devicePixelRatio));
  await check(
    'Course sidebar scrolls without a visible scrollbar and rebounds locally',
    async () => {
      const list = page.locator('.course-list');
      await list.hover();
      await page.mouse.wheel(0, 160);
      await page.waitForFunction(() => document.querySelector('.course-list').scrollTop > 0);
      assert.equal(await list.evaluate((el) => getComputedStyle(el).scrollbarWidth), 'none');
      await scrollSurface('.course-list', 'sidebar');
    },
  );
  await check('Material list and covers rebound and return to their original pixels', async () => {
    await nav('全部资料');
    await button('列表视图').click();
    await scrollSurface('.material-canvas', 'materials-list', { insetX: 8 });
    await button('封面视图').click();
    // Keep outside Chromium's touch-adjustment radius around the sidebar handle.
    await scrollSurface('.material-canvas', 'materials-covers', { insetX: 24 });
  });
  await check('Homework files use the same isolated native scroll boundaries', async () => {
    await nav('作业文件夹');
    await page.getByLabel('作业所属课程', { exact: true }).selectOption(courseID);
    await page.locator('.homework-row').first().waitFor();
    await scrollSurface('.homework-list', 'homework');
  });
  await check('Reminders and local chat history rebound at both ends', async () => {
    await nav('提醒');
    await page.waitForFunction(
      () =>
        !document.querySelector('.notification-status')?.textContent.includes('正在检查通知状态'),
    );
    await scrollSurface('.reminder-workspace', 'reminders');
    await nav('AI 助手');
    await page.locator('.chat-message').first().waitFor();
    await scrollSurface('.chat-scroll', 'chat');
  });
  await check('Settings retain local boundary bounce without scrolling the toolbar', async () => {
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
    await page.getByRole('tab', { name: '外观', exact: true }).click();
    // Keep the gesture on the panel's padding, away from the appearance speed
    // slider (a native touch drag would legitimately change its value).
    await scrollSurface('.settings-scroll', 'settings', { insetX: 24 });
  });
  await check(
    'Plan inspector and day agenda rebound while preserving the date and mode',
    async () => {
      await nav('计划');
      await jumpScheduleDate(page, '2030-11-18');
      await scrollSurface('.schedule-options-scroll', 'schedule-inspector');
      await selectScheduleMode(page, '计划日程视图');
      await scrollSurface('.schedule-day-view', 'schedule-day');
      assert.equal(await page.locator('.schedule-workspace').getAttribute('data-view'), 'agenda');
      assert.equal(
        await page.locator('.schedule-workspace').getAttribute('data-day'),
        '2030-11-18',
      );
    },
  );
  await check(
    'Nested timetable settings rebound inside the modal without moving the page',
    async () => {
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await selectScheduleMode(page, '查看课表');
      await button('学期设置').click();
      const dialog = page.getByRole('dialog', { name: '学期设置', exact: true });
      await dialog.waitFor();
      await dialog.getByText('按已知日期和周次推算', { exact: true }).click();
      const backgroundTop = await page
        .locator('.schedule-options-scroll')
        .evaluate((el) => el.scrollTop);
      // Scroll the form's padding, not a nested time input or section-time list.
      await scrollSurface('[role=dialog] .modal-body', 'timetable-modal', { insetX: 10 });
      assert.equal(
        await page.locator('.schedule-options-scroll').evaluate((el) => el.scrollTop),
        backgroundTop,
      );
      assert.equal(
        await dialog
          .locator('.section-times')
          .evaluate((el) => getComputedStyle(el).overscrollBehaviorY),
        'auto',
      );
      await button('取消', dialog).click();
      await dialog.waitFor({ state: 'detached' });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 680 }),
      );
    },
  );
  await check(
    'Choice menu and global search results rebound without scrolling their owners',
    async () => {
      await page.getByLabel('学期标签', { exact: true }).click();
      await scrollSurface('.choice-popup:popover-open', 'choice-menu', { insetX: 3 });
      await page.keyboard.press('Escape');
      await page.getByRole('combobox', { name: '搜索课程、资料和计划', exact: true }).fill('回弹');
      await scrollSurface('.workspace-search-results', 'global-search', { insetX: 3 });
      await page.keyboard.press('Escape');
    },
  );
  await check(
    'Reduced motion suppresses compositor bounce after prior gestures have settled',
    async () => {
      await nav('提醒');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await scrollSurface('.reminder-workspace', 'reminders-reduced', { visual: false });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    },
  );
  await check(
    'Minimum dark window preserves visible boundary feedback and restoration',
    async () => {
      await page.evaluate(async () => {
        const current = await window.teachshelf.snapshot();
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
          { root: current.root, revision: current.revision },
        );
      });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await scrollSurface('.reminder-workspace', 'reminders-dark-minimum');
    },
  );
  assert.deepEqual(errors, []);
  const report = { passed: true, checks, measurements, errors, evidence };
  await fs.writeFile(path.join(evidence, 'scroll-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, 'scroll-failure.png') }).catch(() => {});
  console.error(JSON.stringify({ checks, measurements, errors, root, evidence }, null, 2));
  throw error;
} finally {
  await cdp?.detach().catch(() => {});
  await app?.close();
}
