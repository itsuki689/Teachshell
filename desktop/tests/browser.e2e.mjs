import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer, loadEnv } from 'vite';
import { contrastRatio } from '../shared/appearance.ts';
import { checkWorkspaceNavigation } from './browser-navigation.mjs';
import { checkLibraryLayout } from './browser-library-layout.mjs';
import { assertSingleChoiceArrow } from './choice-ui.mjs';
import { planDateTime, selectScheduleMode } from './schedule-ui.mjs';

const screenshots = process.env.TEACHSHELF_SCREENSHOT_DIR || 'test-results/browser';
const { TEACHSHELL_CHROMIUM } = loadEnv('browser', process.cwd(), 'TEACHSHELL_');
const server = await createServer({
  mode: 'browser',
  cacheDir: 'node_modules/.vite-browser-tests',
  server: { port: 5175, strictPort: false, watch: null },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, executablePath: TEACHSHELL_CHROMIUM });
  const page = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: { width: 1260, height: 800 },
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2026-11-16T09:10:00+08:00'));
  const url = server.resolvedUrls.local[0];
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const nav = (name) => button(name, page.locator('.sidebar')).click();
  const status = (text) => page.locator('.statusbar').getByText(text, { exact: true });
  async function capture(name) {
    // Vue keeps the initial transparent frame until a paint, even with reduced motion.
    if (name !== 'failure')
      await page.waitForFunction(
        () => !document.querySelector('.modal-enter-active, .modal-leave-active'),
      );
    await page.screenshot({ path: path.join(screenshots, name + '.png'), animations: 'disabled' });
  }
  const focused = (field) => field.evaluate((el) => el === document.activeElement);
  async function contrast(target) {
    await page.mouse.move(1, 1);
    const [ink, paper] = await target.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
      const style = getComputedStyle(el);
      return [style.color, style.backgroundColor];
    });
    const channels = (color) => {
      assert.match(color, /^rgb\(/, 'Expected an opaque control, got ' + color);
      return color.match(/\d+/g).map((v) => Number(v) / 255);
    };
    const ratio = contrastRatio(channels(ink), channels(paper));
    assert.ok(ratio >= 4.5, ink + ' on ' + paper + ' = ' + ratio);
    return ratio.toFixed(2);
  }
  try {
    await page.goto(url);
    await page.locator('.app-body').waitFor();
    await assertSingleChoiceArrow(page);
    assert.match(await page.title(), /浏览器预览/);
    const csp = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');
    assert.ok(csp.includes("connect-src 'self' ws://" + new URL(url).host + ';'));
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    const handle = page.getByRole('separator', { name: '调整侧栏宽度' });
    await checkWorkspaceNavigation(page, capture);
    await page.reload();
    await page.locator('.app-body').waitFor();
    await handle.press('End');

    await button('编辑资料').click();
    const bar = page.locator('.selection-bar');
    await button('全选', bar).click();
    await bar.getByText('已选择 4 份').waitFor();
    for (const [width, height] of [
      [1260, 800],
      [1020, 680],
    ]) {
      await page.setViewportSize({ width, height });
      for (const name of ['移除记录', '取消选择']) await button(name, bar).waitFor();
      const clipped = await bar.getByRole('button').evaluateAll((nodes) =>
        nodes
          .filter((el) => {
            const { left, right, top, height } = el.getBoundingClientRect();
            return [left + 3, right - 3].some(
              (x) => !el.contains(document.elementFromPoint(x, top + height / 2)),
            );
          })
          .map((el) => el.innerText),
      );
      assert.deepEqual(clipped, []);
      await capture('selection-' + width);
    }
    await button('取消选择', bar).click();
    await button('完成资料编辑').click();
    const inspector = page.locator('.inspector');
    const row = (name) =>
      page.locator('.materials-table tbody tr[data-browser-id]').filter({ hasText: name });
    await row('课堂笔记').click();
    await inspector.waitFor();
    const star = button('收藏 课堂笔记');
    const box = await star.boundingBox();
    assert.ok(box.x + box.width <= (await inspector.boundingBox()).x);
    await star.click();
    await button('取消收藏 课堂笔记').waitFor();
    await capture('inspector');
    await page.keyboard.press('Escape');
    await inspector.waitFor({ state: 'hidden' });
    assert.equal(await row('课堂笔记').getAttribute('aria-selected'), 'true');
    await row('课堂笔记').click();
    await inspector.getByText('课堂笔记.md', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await inspector.waitFor({ state: 'hidden' });
    await button('封面视图').click();
    const cover = page.locator('.material-cover').filter({ hasText: '课堂笔记' });
    assert.equal(await cover.getAttribute('aria-selected'), 'true');
    await cover.click();
    await inspector.getByText('课堂笔记.md', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await inspector.waitFor({ state: 'hidden' });
    await button('列表视图').click();
    console.log('PASS Multi-select controls, sidebar labels and inspector at minimum window size');

    for (const [name, ext] of [
      ['课堂笔记', 'md'],
      ['遍历示意图', 'png'],
    ]) {
      await row(name).click();
      await button('预览', inspector).click();
      const preview = dialog(name + '.' + ext);
      if (ext === 'md') {
        const article = preview.locator('.markdown-preview > article');
        const source = preview.locator('.markdown-preview > pre');
        const background = (el) => getComputedStyle(el).backgroundColor;
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme });
          await article.locator('strong').filter({ hasText: '课堂笔记' }).waitFor();
          await capture('markdown-' + colorScheme);
          const paper = await article.evaluate(background);
          assert.match(paper, /^rgb\(/, 'Markdown reading surface must be opaque');
          await button('查看源码', preview).click();
          assert.match(await source.innerText(), /^# /);
          assert.equal(await source.evaluate(background), paper);
          await button('阅读模式', preview).click();
        }
        await page.emulateMedia({ colorScheme: 'light' });
      } else {
        const image = preview.locator('.image-scroll img');
        await image.evaluate((el) => el.decode());
        const width = async () => (await image.boundingBox()).width;
        const fit = await width();
        await button('放大', preview).click();
        assert.ok((await width()) > fit);
        await button('原始大小', preview).click();
        assert.equal(await width(), await image.evaluate((el) => el.naturalWidth));
        await button('适应窗口', preview).click();
        assert.equal(await width(), fit);
        await capture('image');
      }
      await button('关闭', preview).click();
      await page.keyboard.press('Escape');
      await inspector.waitFor({ state: 'hidden' });
    }
    console.log('PASS Markdown reading/source and image zoom/fit');

    await nav('新建课程');
    const course = dialog('新建课程');
    const field = course.getByLabel('课程名称', { exact: true });
    assert.ok(await focused(field));
    assert.equal(
      await course.getByRole('group', { name: '课程预设颜色' }).getByRole('button').count(),
      12,
    );
    await field.fill('临时课程');
    await page.keyboard.press('Escape');
    const discard = dialog('丢弃未保存的课程修改？');
    assert.ok(await focused(button('取消', discard)));
    await capture('draft');
    await page.keyboard.press('Enter');
    await discard.waitFor({ state: 'hidden' });
    assert.equal(await field.inputValue(), '临时课程');
    await button('保存', course).click();
    await button('编辑课程 临时课程').waitFor({ state: 'attached' });
    console.log('PASS Course focus, palette, safe default and preserved draft');

    await page.emulateMedia({ colorScheme: 'dark' });
    await nav('今日概览');
    const create = button('新建计划');
    const today = await contrast(create);
    await capture('today-dark');
    await create.click();
    const editor = dialog('新建计划');
    const title = editor.getByLabel('计划名称', { exact: true });
    assert.ok(await focused(title));
    assert.equal(await planDateTime(editor, '开始').inputValue(), '2026-11-16T10:00');
    assert.equal(await planDateTime(editor, '结束').inputValue(), '2026-11-16T11:00');
    await title.fill('浏览器回归');
    await button('保存', editor).click();
    await editor.waitFor({ state: 'hidden' });
    await page.locator('.today-workspace').getByText('浏览器回归', { exact: true }).waitFor();
    console.log('PASS Next whole hour, 24-hour clock and plan creation');

    await nav('计划');
    await selectScheduleMode(page, '查看课表');
    const week = await contrast(button('新建计划', page.locator('.schedule-datebar')));
    await button('更多新建计划方式').click();
    const menu = page.locator('.create-menu');
    const textColor = (el) => getComputedStyle(el).color;
    const menuText = await page.getByLabel('计划课程筛选', { exact: true }).evaluate(textColor);
    for (const name of ['预留空档', '添加全天安排']) {
      const item = menu.getByRole('menuitem', { name, exact: true });
      assert.equal(await item.evaluate(textColor), menuText);
      assert.ok((await item.boundingBox()).width >= (await menu.boundingBox()).width * 0.9);
    }
    await capture('week-menu-dark');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    const board = page.locator('.timeline-board');
    const before = await board.boundingBox();
    await button('收起计划面板').click();
    await button('展开计划面板').waitFor();
    assert.ok((await board.boundingBox()).width > before.width);
    await capture('week-dark');
    await button('展开计划面板').click();
    await button('计划列表视图').click();
    const list = dialog('计划列表');
    await list.waitFor();
    await assertSingleChoiceArrow(page);
    assert.equal(await list.getByText('计划列表', { exact: true }).count(), 1);
    const filter = await contrast(list.getByLabel('计划状态筛选'));
    await capture('plan-list-dark');
    await button('关闭', list).click();
    console.log('PASS Collapsible week and single list title. Dark contrast ratios', {
      today,
      week,
      filter,
    });

    // Delay just the desktop-only chooser to exercise the pending and cancelled states.
    await page.evaluate(() => {
      window.teachshelf.importTimetable = () =>
        new Promise((resolve) => {
          window.cancelImport = () => resolve(null);
        });
    });
    await button('导入课表 JSON').click();
    await status('正在导入课表…').waitFor();
    await page.locator('.statusbar .spinning').waitFor();
    await page.evaluate(() => window.cancelImport());
    await status('已取消导入课表').waitFor();
    await nav('作业中心');
    const task = page.getByLabel('作业状态 提交习题', { exact: true });
    await task.selectOption('working');
    await page.locator('.assignment-row select.working').waitFor({ state: 'attached' });
    await button('作业文件夹', page.locator('.assignments')).click();
    assert.equal(
      await page.locator('.workspace-actions [aria-current="page"]').innerText(),
      '作业',
    );
    await status('作业目录已读取').waitFor();
    const bell = page.locator('[data-toolbar-action="reminders"]');
    await bell.click();
    await page.getByRole('heading', { name: '提醒', exact: true }).waitFor();
    assert.equal(await bell.getAttribute('aria-current'), 'page');
    await status('作业目录已读取').waitFor({ state: 'hidden' });
    console.log('PASS Import progress, assignment status and clearing stale messages');

    assert.equal(await page.locator('.error-toast, vite-error-overlay').count(), 0);
    await page.reload();
    await button('收藏 课堂笔记').waitFor();
    assert.equal(await button('编辑课程 临时课程').count(), 0);
    await checkLibraryLayout(page);
    await page.goto(url + '?empty');
    await page.locator('.app-body').waitFor();
    await page.locator('.statusbar').getByText('0 门课程 · 0 份资料').waitFor();
    await assertSingleChoiceArrow(page);
    await capture('empty');
    await button('打开资料库文件夹').click();
    await page
      .locator('.error-toast')
      .getByText(/此操作需要桌面版/)
      .waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS Tab-local changes reset on reload, empty library and no renderer errors');
    console.log('Screenshots', path.resolve(screenshots));
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-400));
    await capture('failure');
    throw error;
  }
} finally {
  await browser?.close();
  await server.close();
}
