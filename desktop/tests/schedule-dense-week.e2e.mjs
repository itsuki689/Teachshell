/** Dense semester calendar: gesture latency, day-header feedback and cache freshness. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { saveAdvancedPlan } from '../electron/services/course/plans.ts';
import { jumpScheduleDate } from './schedule-ui.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-dense-week-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
const sample = JSON.parse(
  await fs.readFile(path.join(desktop, '../Resources/Timetable/Sample-undergraduate.json'), 'utf8'),
);
const { summary } = await repo.importTimetable(sample);
await repo.saveTimetableSettings(summary.termID, {
  weekOneMonday: '2026-09-07T00:00:00+08:00',
  weekCount: 20,
});
await repo.saveAppearance({ appearance: 'dark', animateWeekNavigation: true });
const state = repo.state;
await repo.close();
const start = Date.parse('2026-11-17T00:00:00+08:00');
const at = (day, h = 0, m = 0) =>
  new Date(start + day * 86400000 + (h * 60 + m) * 60000).toISOString();
for (let i = 0; i < 264; i++)
  saveAdvancedPlan(state, {
    title: `${i % 3 ? '课程项目' : '志愿服务'} ${i + 1} · 实验报告与交付检查`,
    content: '模拟密集日历：执行、截止、跨天安排与关联资料。'.repeat(5),
    kind: i % 3 ? '作业' : '志愿服务',
    courseID: state.courses[i % state.courses.length].id,
    startsAt: at(i % 49, 18 + (i % 4), i % 2 ? 30 : 0),
    endsAt: at(i % 49, 19 + (i % 4), i % 2 ? 30 : 0),
    deadline: at((i % 49) + 1, 23, 59),
    hasExecutionTime: i % 4 !== 0,
    isAllDay: i % 9 === 0,
    showInMonth: true,
  });
for (let i = 0; i < 12; i++)
  saveAdvancedPlan(state, {
    title: `固定值班 ${i + 1}`,
    startsAt: at(i % 7, 7 + i),
    endsAt: at(i % 7, 8 + i),
    hasExecutionTime: true,
    isAllDay: false,
    origin: 'fixed',
    repeatRule: { frequency: i % 3 === 0 ? 'daily' : 'weekly', interval: 1, until: at(70) },
  });
await fs.writeFile(path.join(root, 'library/library.json'), JSON.stringify(state, null, 2));
let app, page;
const errors = [],
  measurements = [];
const button = (name) => page.getByRole('button', { name, exact: true });
async function settled() {
  await page.waitForFunction(() => {
    const el = document.querySelector('.week-strip');
    return (
      el &&
      !el.getAnimations().length &&
      Math.abs(new DOMMatrixReadOnly(getComputedStyle(el).transform).m41) < 0.5
    );
  });
}
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setBounds({ width: 1260, height: 800 });
    w.show();
    w.focus();
  });
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await jumpScheduleDate(page, '2026-12-01');
  await settled();
  await page.evaluate(() => {
    window.weekLatencies = [];
    window.weekFrames = [];
    window.weekInput = 0;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.classList.contains('week-strip'))
        window.weekLatencies.push(performance.now() - window.weekInput);
      return animate.apply(this, args);
    };
    document.addEventListener(
      'click',
      (e) => {
        if (e.target.closest('button[aria-label="下一周"],button[aria-label="上一周"]'))
          window.weekInput = performance.now();
      },
      true,
    );
  });
  for (const [name, day] of [
    ['下一周', '2026-12-08'],
    ['下一周', '2026-12-15'],
    ['上一周', '2026-12-08'],
    ['上一周', '2026-12-01'],
  ]) {
    await button(name).click();
    await settled();
    assert.equal(await page.locator('.schedule-workspace').getAttribute('data-day'), day);
  }
  const clicks = await page.evaluate(() => window.weekLatencies.splice(0));
  measurements.push({ kind: 'button', latencies: clicks });
  console.log('MEASURE button-to-animation', clicks);
  if (!process.env.TEACHSHELF_PROFILE_ONLY)
    assert.ok(Math.max(...clicks) < 100, 'A dense week starts its slide within 100 ms');
  const cdp = await page.context().newCDPSession(page);
  const box = await page.locator('.week-viewport').boundingBox();
  for (const [direction, expectedDay] of [
    [1, '2026-12-08'],
    [-1, '2026-12-01'],
    [1, '2026-12-08'],
  ]) {
    await page.evaluate(() => {
      window.weekFrames = [];
      window.recordFrames = true;
      const frame = (t) => {
        window.weekFrames.push(t);
        if (window.recordFrames) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    await cdp.send('Input.synthesizeScrollGesture', {
      x: box.x + box.width * 0.65,
      y: box.y + box.height * 0.4,
      xDistance: -42 * direction,
      yDistance: 0,
      speed: 1800,
      gestureSourceType: 'mouse',
      preventFling: true,
    });
    await settled();
    const frames = await page.evaluate(() => {
      window.recordFrames = false;
      return window.weekFrames;
    });
    const maxGap = Math.max(0, ...frames.slice(1).map((t, i) => t - frames[i]));
    measurements.push({ kind: 'native-short-flick', direction, maxFrameGap: maxGap });
    console.log('MEASURE native-short-flick maximum frame gap', maxGap);
    assert.equal(await page.locator('.schedule-workspace').getAttribute('data-day'), expectedDay);
    if (!process.env.TEACHSHELF_PROFILE_ONLY)
      assert.ok(maxGap < 100, `No mid-slide frame stall: ${maxGap} ms`);
  }
  await cdp.detach();
  await jumpScheduleDate(page, '2026-12-01');
  await settled();
  const heading = page
    .locator('.timeline-board .weekday-heading')
    .filter({ has: button('选择日期 2026-12-03') });
  const title = heading.getByRole('button', { name: '选择日期 2026-12-03', exact: true });
  await title.hover();
  const hover = await heading.evaluate((el) => ({
    parent: getComputedStyle(el).backgroundColor,
    button: getComputedStyle(el.querySelector('button')).backgroundColor,
    height: el.getBoundingClientRect().height,
    buttonHeight: el.querySelector('button').getBoundingClientRect().height,
  }));
  if (!process.env.TEACHSHELF_PROFILE_ONLY) {
    assert.notEqual(hover.parent, 'rgba(0, 0, 0, 0)');
    assert.equal(hover.button, 'rgba(0, 0, 0, 0)', 'Child button must not paint a partial stripe');
  }
  await page.screenshot({ path: path.join(evidence, 'dense-week-header-hover.png') });
  await page.mouse.down();
  const pressed = await title.evaluate((el) => ({
    transform: getComputedStyle(el).transform,
    background: getComputedStyle(el).backgroundColor,
  }));
  if (!process.env.TEACHSHELF_PROFILE_ONLY) {
    assert.equal(pressed.transform, 'none');
    assert.equal(pressed.background, 'rgba(0, 0, 0, 0)');
  }
  await page.mouse.up();
  assert.equal(await title.getAttribute('aria-pressed'), 'true');
  assert.equal(
    await page.locator('.timeline-board .timeline-day.selected').getAttribute('data-day'),
    '2026-12-03',
  );
  await page.screenshot({ path: path.join(evidence, 'dense-week-header-selected.png') });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.timeline-board .weekday-heading.selected').count(), 0);
  await page.evaluate(() =>
    window.teachshelf.savePlan({
      title: '缓存刷新后新增活动',
      startsAt: '2026-12-03T13:00:00+08:00',
      endsAt: '2026-12-03T14:00:00+08:00',
      hasExecutionTime: true,
      isAllDay: false,
    }),
  );
  await page.locator('.timeline-event').filter({ hasText: '缓存刷新后新增活动' }).waitFor();
  await page.getByLabel('活动', { exact: true }).uncheck();
  await page
    .locator('.timeline-event')
    .filter({ hasText: '缓存刷新后新增活动' })
    .waitFor({ state: 'detached' });
  await page.getByLabel('活动', { exact: true }).check();
  await page.locator('.timeline-event').filter({ hasText: '缓存刷新后新增活动' }).waitFor();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  await title.hover();
  await page.screenshot({ path: path.join(evidence, 'dense-week-minimum.png') });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, 'dense-week-metrics.json'),
    JSON.stringify({ measurements, hover, pressed, errors }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, measurements, hover, pressed, errors, evidence }));
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, 'dense-week-failure.png') }).catch(() => {});
  throw error;
} finally {
  await app?.close();
}
