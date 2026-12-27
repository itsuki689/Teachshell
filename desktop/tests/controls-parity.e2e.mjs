/** Real Electron controls, native Swift dimensions, synthetic library only. */
import { openWorkspace } from './workspace-navigation.mjs';
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSingleChoiceArrow } from './choice-ui.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-controls-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'screenshots');
await fs.mkdir(evidence, { recursive: true });
const checks = [],
  errors = [];
let app, page;
let completed = false;
const b = (name) => page.getByRole('button', { name, exact: true });
const nav = (name) => openWorkspace(page, name);
const popup = () => page.locator('.choice-popup:popover-open');
async function check(name, run) {
  await run();
  checks.push(name);
  console.log('PASS', name);
}
async function capture(name) {
  await page.waitForFunction(
    () =>
      !document.querySelector('.modal-enter-active, .modal-leave-active, .appearance-curtain') &&
      [...document.querySelectorAll('.choice-popup')].every((element) =>
        element.getAnimations().every((animation) => animation.playState !== 'running'),
      ),
  );
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(evidence, `controls-${name}.png`) });
}
async function select(name, option, within = page) {
  await within.getByRole('combobox', { name, exact: true }).click();
  await popup().getByRole('option', { name: option, exact: true }).click();
  assert.equal(await popup().count(), 0);
}
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  await page.emulateMedia({ colorScheme: 'light' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await check('Custom selectors keep one arrow under theme overrides', async () => {
    await assertSingleChoiceArrow(page);
    const theme = await page.addStyleTag({
      content: '.sidebar select { appearance: auto; }',
    });
    try {
      await assertSingleChoiceArrow(page);
      if (!(await page.evaluate(() => CSS.supports('appearance', 'base-select')))) return;
      await theme.evaluate((node) => {
        node.textContent = '.sidebar select { appearance: base-select !important; }';
      });
      const control = page.getByLabel('课程状态', { exact: true });
      assert.equal(await control.evaluate((n) => getComputedStyle(n).appearance), 'base-select');
      assert.equal(
        await control.evaluate((n) => getComputedStyle(n, '::picker-icon').display),
        'none',
      );
    } finally {
      await theme.evaluate((node) => node.remove());
    }
  });
  await check('Forced colors keep filter icons clear and popup text readable', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    try {
      await assertSingleChoiceArrow(page);
      await b('筛选资料').click();
      await assertSingleChoiceArrow(page);
      for (const name of ['格式筛选', '类别筛选']) {
        const choice = page.getByLabel(name, { exact: true });
        assert.ok(await choice.evaluate((n) => parseFloat(getComputedStyle(n).fontSize) > 0));
      }
      await page.keyboard.press('Escape');
      const filters = page.locator('.icon-select select');
      assert.deepEqual(
        await filters.evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).fontSize)),
        ['0px'],
      );
      await page.getByLabel('排序', { exact: true }).click();
      const option = popup().getByRole('option', { name: '最近添加' });
      assert.ok(await option.evaluate((n) => parseFloat(getComputedStyle(n).fontSize) > 0));
      await page.keyboard.press('Escape');
    } finally {
      await page.emulateMedia({ forcedColors: 'none' });
    }
  });
  const courses = await page.evaluate(async () => {
    for (let i = 0; i < 18; i++)
      await window.teachshelf.createCourse({
        name:
          i === 17
            ? '超长中文课程名称：软件工程与跨平台桌面交互设计、排版及教学资料同步验证'
            : i === 0
              ? 'Alpha 课程'
              : '课程' + String(i + 1).padStart(2, '0'),
        semester: i % 2 ? '2026 秋季' : '2026 春季',
      });
    return (await window.teachshelf.snapshot()).state.courses;
  });
  await check('Sidebar and toolbar symbols match native meanings and optical sizing', async () => {
    const brand = page.locator('.brand-symbol');
    assert.equal(await brand.getAttribute('data-symbol'), 'books-filled');
    assert.ok((await brand.locator('path').count()) > 0);
    const brandBox = await brand.boundingBox();
    assert.equal(brandBox.width, 27);
    assert.equal(brandBox.height, 27);
    const symbols = await page
      .locator('.workspace-links svg')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.symbol));
    assert.deepEqual(symbols, [
      'calendar-today',
      'tray-full',
      'calendar',
      'clipboard-list',
      'sparkles',
    ]);
    assert.equal(
      await page.locator('[data-toolbar-action=settings] [data-symbol=gear]').count(),
      1,
    );
    await capture('library-light');
  });
  await check(
    'Course counts appear on hover and selection without moving or resizing the course label',
    async () => {
      const course = page.locator('.course-row').filter({ hasText: 'Alpha 课程' });
      const label = course.locator('.course-label');
      const count = course.locator('.count');
      const courseID = await course.getAttribute('data-course-id');
      await b('隐藏侧栏').hover();
      const before = await label.boundingBox();
      await page.waitForFunction((id) => {
        const row = document.querySelector(`[data-course-id="${id}"]`);
        return (
          row.querySelector('.count').getBoundingClientRect().left >=
          row.getBoundingClientRect().right
        );
      }, courseID);
      await course.hover();
      await page.waitForFunction((id) => {
        const row = document.querySelector(`[data-course-id="${id}"]`);
        return (
          row.querySelector('.count').getBoundingClientRect().right <=
          row.getBoundingClientRect().right
        );
      }, courseID);
      const hovered = await label.boundingBox();
      assert.equal(hovered.x, before.x);
      assert.equal(hovered.width, before.width);
      await course.click();
      await page.getByRole('heading', { name: 'Alpha 课程', exact: true }).waitFor();
      await b('隐藏侧栏').hover();
      assert.equal(await course.getAttribute('aria-current'), 'page');
      const selected = await label.boundingBox();
      assert.equal(selected.x, before.x);
      assert.equal(selected.width, before.width);
      const rowBox = await course.boundingBox(),
        countBox = await count.boundingBox();
      assert.ok(countBox.x >= rowBox.x && countBox.x + countBox.width <= rowBox.x + rowBox.width);
      await nav('全部资料');
    },
  );
  await check(
    'Collapsing the sidebar expands the canvas and preserves course selection, filters and history navigation',
    async () => {
      await select('学期标签', '2026 春季');
      const course = page.locator('.course-row').filter({ hasText: 'Alpha 课程' });
      await course.click();
      await page.getByRole('heading', { name: 'Alpha 课程', exact: true }).waitFor();
      const sidebar = await page.locator('.sidebar').boundingBox(),
        before = await page.locator('.main-pane').boundingBox();
      assert.equal(await b('隐藏侧栏').getAttribute('aria-expanded'), 'true');
      await b('隐藏侧栏').click();
      await page.locator('.sidebar').waitFor({ state: 'hidden' });
      assert.equal(await b('显示侧栏').getAttribute('aria-expanded'), 'false');
      const expanded = await page.locator('.main-pane').boundingBox();
      assert.ok(Math.abs(expanded.width - before.width - sidebar.width) < 2);
      assert.ok(await page.getByRole('heading', { name: 'Alpha 课程', exact: true }).isVisible());
      await capture('sidebar-collapsed');
      await b('后退').click();
      await page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
      await b('前进').click();
      await page.getByRole('heading', { name: 'Alpha 课程', exact: true }).waitFor();
      assert.equal(await page.locator('.sidebar').isVisible(), false);
      await b('显示侧栏').click();
      await page.locator('.sidebar').waitFor({ state: 'visible' });
      assert.equal(await b('隐藏侧栏').getAttribute('aria-expanded'), 'true');
      assert.equal(await course.getAttribute('aria-current'), 'page');
      assert.equal(await page.getByLabel('学期标签', { exact: true }).inputValue(), '2026 春季');
      assert.equal(await page.getByLabel('课程状态', { exact: true }).inputValue(), 'active');
      assert.equal(await page.locator('.course-row').count(), 9);
      await page.waitForFunction(({ x, width }) => {
        const canvas = document.querySelector('.main-pane').getBoundingClientRect();
        return canvas.x === x && canvas.width === width;
      }, before);
      const restored = await page.locator('.main-pane').boundingBox();
      assert.equal(restored.x, before.x);
      assert.equal(restored.width, before.width);
      await nav('全部资料');
      await select('学期标签', '全部标签');
    },
  );
  await check(
    'Mouse selection filters real courses and compact controls retain 12px type',
    async () => {
      await select('学期标签', '2026 秋季');
      assert.equal(await page.locator('.course-row').count(), 9);
      const style = await page.getByLabel('学期标签', { exact: true }).evaluate((n) => ({
        font: getComputedStyle(n).fontSize,
        appearance: getComputedStyle(n).appearance,
      }));
      assert.equal(style.font, '12px');
      assert.equal(style.appearance, 'none');
      await select('学期标签', '全部标签');
      assert.equal(await page.locator('.course-row').count(), 18);
    },
  );
  await check(
    'Arrow highlight is separate from selection; Escape, Home, End and Enter work',
    async () => {
      const control = page.getByLabel('课程状态', { exact: true });
      await control.focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await popup().count(), 1);
      assert.ok(await popup().evaluate((n) => n.scrollHeight <= n.clientHeight));
      await page.keyboard.press('End');
      assert.equal(await control.inputValue(), 'active');
      assert.equal(await popup().locator('.highlighted').textContent(), '全部课程');
      await page.keyboard.press('Escape');
      assert.equal(await control.inputValue(), 'active');
      assert.equal(await popup().count(), 0);
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      assert.equal(await control.inputValue(), 'archived');
      assert.equal(await page.locator('.course-row').count(), 0);
      await control.focus();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Home');
      await page.keyboard.press('Enter');
      assert.equal(await control.inputValue(), 'active');
    },
  );
  await check(
    'Sorting popup sizes to content, highlights selection without a checkmark, dismisses outside and preserves Tab focus',
    async () => {
      const control = page.getByLabel('排序', { exact: true });
      await control.click();
      const metrics = await popup().evaluate((n) => ({
        width: n.getBoundingClientRect().width,
        opacity: getComputedStyle(n).backgroundColor,
        radius: getComputedStyle(n).borderRadius,
        row: n.querySelector('[role=option]').getBoundingClientRect().height,
      }));
      assert.ok(metrics.width >= 80 && metrics.width < 200);
      assert.equal(await popup().locator('.choice-check').count(), 0);
      assert.equal(metrics.row, 30);
      assert.equal(metrics.radius, '8px');
      assert.equal(metrics.opacity, 'rgb(245, 245, 245)');
      assert.equal(await popup().getByRole('option', { selected: true }).textContent(), '最近添加');
      await capture('sort-popup-light');
      await page.getByLabel('搜索资料', { exact: true }).click();
      assert.equal(await popup().count(), 0);
      await control.click();
      await page.keyboard.press('Tab');
      assert.equal(await popup().count(), 0);
      await select('排序', '名称');
      assert.equal(await control.inputValue(), 'name');
    },
  );
  await check(
    'Plan modal choices scroll, fit long names, stay in viewport and preserve modal on Escape',
    async () => {
      await nav('计划');
      await b('新建计划').click();
      const dialog = page.getByRole('dialog', { name: '新建计划', exact: true });
      await dialog.getByLabel('课程', { exact: true }).click();
      await page.keyboard.press('End');
      const highlighted = popup().locator('.highlighted');
      assert.equal(await highlighted.getAttribute('title'), courses.at(-1).name);
      assert.ok(await popup().evaluate((n) => n.scrollTop > 0));
      const metrics = await highlighted.locator('.choice-label').evaluate((n) => ({
        client: n.clientWidth,
        scroll: n.scrollWidth,
        overflow: getComputedStyle(n).textOverflow,
      }));
      assert.equal(metrics.overflow, 'ellipsis');
      // DOM width metrics round separately; Linux font rasterization can add
      // one pixel even when the label fits its measured fractional width.
      assert.ok(metrics.scroll - metrics.client <= 1, JSON.stringify(metrics));
      const box = await popup().boundingBox();
      assert.ok(
        box.x >= 6 &&
          box.y >= 6 &&
          box.x + box.width <= (await page.evaluate(() => innerWidth)) - 5 &&
          box.height <= 330,
      );
      await capture('plan-course-popup');
      await page.keyboard.press('Escape');
      assert.equal(await popup().count(), 0);
      assert.ok(await dialog.isVisible());
      assert.equal(await dialog.getByLabel('课程', { exact: true }).inputValue(), '');
      await dialog.getByLabel('课程', { exact: true }).click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      assert.equal(
        await dialog.getByLabel('课程', { exact: true }).inputValue(),
        courses.at(-1).id,
      );
      await dialog.getByLabel('计划名称', { exact: true }).fill('下拉真实绑定验证');
      await select('计划类型', '固定计划', dialog);
      await dialog.getByLabel('安排执行时间', { exact: true }).check();
      await dialog.getByLabel('重复安排', { exact: true }).check();
      await select('重复频率', '每天', dialog);
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      const state = await page.evaluate(() => window.teachshelf.snapshot());
      const saved = state.state.tasks.find((p) => p.title === '下拉真实绑定验证');
      assert.equal(saved.courseID, courses.at(-1).id);
      assert.equal(saved.origin, 'fixed');
      assert.equal(saved.repeatRule.frequency, 'daily');
    },
  );
  await check('Classic scrollbars leave enough room for the full course label', async () => {
    const style = await page.addStyleTag({
      content: `
      .choice-popup { scrollbar-width: auto; scrollbar-gutter: stable; }
      .choice-popup::-webkit-scrollbar { width: 18px; }
      .choice-label { font-size: 15px; letter-spacing: .2px; }
    `,
    });
    try {
      await b('新建计划').click();
      const dialog = page.getByRole('dialog', { name: '新建计划', exact: true });
      await dialog.getByLabel('课程', { exact: true }).click();
      await page.keyboard.press('End');
      const metrics = await popup().evaluate((element) => {
        const label = element.querySelector('.highlighted .choice-label');
        return {
          gutter: element.offsetWidth - element.clientWidth,
          clipped: label.scrollWidth - label.clientWidth,
        };
      });
      assert.ok(metrics.gutter >= 18, 'Fixture uses a real, space-consuming scrollbar');
      assert.ok(metrics.clipped <= 1, JSON.stringify(metrics));
      await capture('classic-scrollbar-popup');
      await page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    } finally {
      await style.evaluate((element) => element.remove());
    }
  });
  await check(
    'Recurring occurrence disables protected choices and scope change re-enables them',
    async () => {
      await page
        .locator('.timeline-event')
        .filter({ hasText: '下拉真实绑定验证' })
        .first()
        .dblclick();
      const dialog = page.getByRole('dialog', { name: '编辑计划', exact: true });
      assert.equal(await dialog.getByLabel('计划类型', { exact: true }).isDisabled(), true);
      assert.equal(await dialog.getByLabel('重复频率', { exact: true }).isDisabled(), true);
      await select('修改范围', '整组计划', dialog);
      assert.equal(await dialog.getByLabel('计划类型', { exact: true }).isEnabled(), true);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await popup().count(), 0);
    },
  );
  await check(
    'Live choice updates preserve focus and check state; keyboard prefix search selects an existing label',
    async () => {
      await b('计划列表视图').click();
      const list = page.getByRole('dialog', { name: '计划列表', exact: true });
      const control = list.getByLabel('计划课程筛选', { exact: true });
      await control.click();
      await page.keyboard.type('Alpha');
      assert.equal(await popup().locator('.highlighted').textContent(), 'Alpha 课程');
      await page.keyboard.press('Enter');
      assert.equal(await control.inputValue(), courses[0].id);
      await control.click();
      await page.evaluate(() =>
        window.teachshelf.createCourse({ name: '新同步课程', semester: '2026 秋季' }),
      );
      await popup().getByRole('option', { name: '新同步课程', exact: true }).waitFor();
      assert.equal(
        await popup().getByRole('option', { selected: true }).textContent(),
        courses[0].name,
      );
      await page.keyboard.press('Escape');
      await select('计划课程筛选', '全部课程', list);
      await list.getByRole('button', { name: '关闭', exact: true }).click();
      await list.waitFor({ state: 'detached' });
    },
  );
  await check('Quick create exposes matching icons and arrow/escape menu navigation', async () => {
    await b('快捷新建').focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu', { name: '快捷新建菜单' });
    assert.deepEqual(
      await menu.locator('[data-symbol]').evaluateAll((ns) => ns.map((n) => n.dataset.symbol)),
      ['books', 'calendar-plus', 'globe'],
    );
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '新建课程…');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '新建计划…');
    await page.keyboard.press('ArrowDown');
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent.trim()),
      '连接教学网站…',
    );
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '新建课程…');
    await page.keyboard.press('End');
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent.trim()),
      '连接教学网站…',
    );
    const firstItem = menu.getByRole('menuitem').first();
    await firstItem.hover();
    assert.notEqual(
      await firstItem.evaluate((n) => getComputedStyle(n).backgroundColor),
      'rgba(0, 0, 0, 0)',
    );
    await capture('quick-create');
    await page.keyboard.press('Escape');
    assert.equal(await menu.count(), 0);
    assert.equal(
      await page.evaluate(() => document.activeElement.getAttribute('aria-label')),
      '快捷新建',
    );
  });
  await check('Reduced motion skips popup reveal while preserving keyboard selection', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await b('快捷新建').focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu', { name: '快捷新建菜单' });
    assert.equal(await menu.evaluate((n) => n.getAnimations().length), 0);
    await page.keyboard.press('Escape');
    await nav('全部资料');
    await page.getByLabel('排序', { exact: true }).click();
    assert.equal(await popup().evaluate((n) => n.getAnimations().length), 0);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.equal(await popup().count(), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });
  await check('Plan filters and open menus follow system appearance changes', async () => {
    await nav('待完成计划');
    const filter = page.getByLabel('计划状态筛选', { exact: true });
    await filter.click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'system');
    for (const [colorScheme, background] of [
      ['dark', 'rgb(41, 43, 45)'],
      ['light', 'rgb(245, 245, 245)'],
    ]) {
      await page.emulateMedia({ colorScheme });
      for (const control of [filter, popup()])
        assert.equal(
          await control.evaluate((n) => getComputedStyle(n).backgroundColor),
          background,
        );
    }
    await page.keyboard.press('Escape');
  });
  await check(
    'All pages and website dropdown render in dark minimum window without clipped controls',
    async () => {
      await page.evaluate(async () => {
        const s = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          { appearance: 'dark' },
          { root: s.root, revision: s.revision },
        );
      });
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.querySelector('.appearance-curtain'),
      );
      for (const name of [
        '全部资料',
        '我的收藏',
        '最近打开',
        '未分类',
        '作业文件夹',
        '提醒',
        '计划',
        'AI 助手',
      ]) {
        await nav(name);
        await capture('dark-' + name);
      }
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
      for (const tab of ['外观', '顶栏', '资料库', '备份', 'AI 助手', 'MCP', '关于']) {
        await page.getByRole('tab', { name: tab, exact: true }).click();
        await capture('settings-' + tab);
      }
      await page.getByRole('tab', { name: '资料库', exact: true }).click();
      await b('打开教学网站工具').click();
      const dialog = page.getByRole('dialog', { name: '教学网站', exact: true });
      await dialog.getByLabel('网站类型', { exact: true }).click();
      assert.equal(
        await popup().evaluate((n) => getComputedStyle(n).backgroundColor),
        'rgb(41, 43, 45)',
      );
      const box = await popup().boundingBox();
      assert.ok(box.y >= 6 && box.y + box.height <= 680 - 6);
      await capture('website-dark-popup');
      await page.keyboard.press('Escape');
      assert.ok(await dialog.isVisible());
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    },
  );
  assert.deepEqual(errors, []);
  completed = true;
} finally {
  await fs.writeFile(
    path.join(evidence, 'controls-parity-report.json'),
    JSON.stringify(
      {
        checks,
        errors,
        root,
        executable: process.env.TEACHSHELF_EXECUTABLE || 'development Electron',
      },
      null,
      2,
    ),
  );
  if (app) {
    if (!completed) await app.evaluate(({ app }) => app.exit());
    else await app.close();
  }
}
