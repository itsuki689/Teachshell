// Exercise signed v1 and v2 packages in the production Electron host and embedded plugin view.
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examples = path.join(desktop, 'plugin-sdk/examples');
const fixtures = path.join(desktop, 'tests/fixtures');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-workbench-')));
const library = path.join(root, 'library');
const other = path.join(root, 'other-library');
const key = path.join(root, 'author.key');
const cardsID = 'example-flashcards';
const layoutID = 'example-study-workbench';
const legacyID = 'example-selection-summary';
const allCards = ['ui.pages', 'storage', 'plans.create'];
const allLayout = ['ui.theme', 'ui.motion', 'ui.layout'];
const sample = { question: '积分 <x> 如何理解？', answer: '累积量 · <strong>面积</strong>' };
const errors = [];
let app, main;

async function until(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(message);
}
const pack = (...args) =>
  execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/package-plugin.mjs', ...args],
    { cwd: desktop },
  );
async function packageExample(name, upgrade = false) {
  const dir = path.join(examples, name);
  let manifest = path.join(dir, 'manifest.json');
  if (upgrade) {
    const next = JSON.parse(await fs.readFile(manifest, 'utf8'));
    next.version = '1.1.0';
    manifest = path.join(root, name + '-upgrade.json');
    await fs.writeFile(manifest, JSON.stringify(next));
  }
  const file = path.join(root, name + (upgrade ? '-upgrade' : '') + '.teachshell-plugin');
  pack(
    'pack',
    '--manifest',
    manifest,
    '--code',
    path.join(dir, 'plugin.js'),
    '--publisher',
    'Workbench SDK',
    '--private-key',
    key,
    '--output',
    file,
  );
  return file;
}
async function start() {
  const executable = process.env.TEACHSHELF_EXECUTABLE;
  app = await _electron.launch({
    executablePath: executable ?? electron,
    args: executable ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  main = await app.firstWindow();
  main.setDefaultTimeout(10000);
  main.on('pageerror', (err) => errors.push(err.message));
  main.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await main.locator('.app-body').waitFor();
  assert.match(await main.title(), /Teachshell/);
}
async function install(file) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, file);
  return main.evaluate(() => window.teachshelf.installPlugin());
}
function policy(id, permissions, enabled = true) {
  return main.evaluate(
    ({ id, permissions, enabled }) =>
      window.teachshelf.setPluginPolicy(id, { enabled, permissions, hosts: [] }),
    { id, permissions, enabled },
  );
}
async function switchLibrary(root) {
  await app.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
  }, root);
  const after = await main.evaluate(() => window.teachshelf.openLibrary());
  assert.equal(after.root, root);
}
async function nativeMenu(label) {
  await app.evaluate(({ Menu, BrowserWindow }, label) => {
    function find(menu) {
      for (const item of menu.items) {
        if (item.label === label) return item;
        if (item.submenu) {
          const match = find(item.submenu);
          if (match) return match;
        }
      }
    }
    const menu = find(Menu.getApplicationMenu());
    if (!menu?.enabled) throw Error('应用菜单缺少 ' + label);
    menu.click(menu, BrowserWindow.getFocusedWindow());
  }, label);
}
const layoutEntry = () => main.locator(`button[data-plugin-entry="${layoutID}"]`);
const provider = () => main.locator(`article[data-plugin-id="${layoutID}"]`);
async function openLayoutPlugin(tab = '设置') {
  await nativeMenu('设置');
  await main.getByRole('tab', { name: '插件', exact: true }).click();
  await layoutEntry().click();
  await provider().getByRole('tab', { name: tab, exact: true }).click();
}
async function layoutLifecycle(file) {
  await install(file);
  await openLayoutPlugin();
  const selectLayout = () =>
    provider().getByRole('button', { name: '使用工作台布局', exact: true }).click();
  const workbench = () => main.locator('[data-plugin-layout="' + layoutID + '"]');
  await provider().getByRole('button', { name: '启用学习工作台' }).click();
  await provider().getByRole('checkbox', { name: '提供可选主题' }).check();
  await provider().getByRole('checkbox', { name: '提供可选工作台布局' }).check();
  await provider().getByRole('button', { name: '使用主题', exact: true }).click();
  await selectLayout();
  await workbench().waitFor();
  await app.close();
  await start();
  assert.equal(await main.evaluate(async () => (await window.teachshelf.snapshot()).root), library);
  const navigation = main.getByRole('navigation', { name: '顶部导航' });
  for (const name of ['今日概览', '全部资料', '计划', '作业中心', 'AI 助手']) {
    await navigation.getByRole('button', { name, exact: true }).waitFor();
  }
  assert.equal(await navigation.getByRole('button', { name: '提醒', exact: true }).count(), 0);
  await main.locator('[data-toolbar-action="reminders"]').waitFor();
  await workbench().locator('[data-workbench-panel="timetable"]').waitFor();
  await workbench().locator('[data-workbench-panel="plans"]').waitFor();
  await workbench().getByText('此页面尚不可用。', { exact: false }).waitFor();
  await main.waitForFunction((id) => document.documentElement.dataset.pluginTheme === id, layoutID);

  await openLayoutPlugin();
  const grant = provider().getByRole('checkbox', { name: '提供可选工作台布局' });
  await grant.uncheck();
  await main.locator('.plugin-top-navigation').waitFor({ state: 'detached' });
  await until(
    async () =>
      (await grant.isEnabled()) &&
      (await provider().getByRole('button', { name: '使用工作台布局', exact: true }).isDisabled()),
    '撤权后布局仍可选用',
  );
  await main.waitForFunction((id) => document.documentElement.dataset.pluginTheme === id, layoutID);
  await grant.check();
  await until(
    () => provider().getByRole('button', { name: '使用工作台布局', exact: true }).isEnabled(),
    '重新授权后缺少选用入口',
  );
  assert.equal(await main.locator('.plugin-top-navigation').count(), 0);
  await selectLayout();
  await workbench().waitFor();

  await openLayoutPlugin('详情');
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_owner, options) => {
      if (options.title !== '卸载插件') throw new Error('预期插件卸载确认');
      return { response: 1, checkboxChecked: false };
    };
  });
  await provider().getByRole('button', { name: '卸载学习工作台' }).click();
  await provider().waitFor({ state: 'detached' });
  await main.locator('button[data-plugin-entry="nju-teaching"]').waitFor();
  assert.equal(await layoutEntry().count(), 0);
  await main.locator('.plugin-top-navigation').waitFor({ state: 'detached' });
  await main.waitForFunction(() => !document.documentElement.dataset.pluginTheme);
  await main
    .getByRole('navigation', { name: '工作区', exact: true })
    .getByRole('button', { name: '全部资料', exact: true })
    .click();
  await main.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
  await nativeMenu('设置');
  await main.getByRole('tab', { name: '插件', exact: true }).click();
  await main.getByRole('button', { name: '安装或更新插件…' }).waitFor();
  await main.locator('button[data-plugin-entry="nju-teaching"]').waitFor();
  assert.equal(await layoutEntry().count(), 0);
  console.log(
    'PASS layout choice survives restart, revocation requires reselection and uninstall restores built-in navigation',
  );
}
function cardEntry() {
  return main
    .getByRole('navigation', { name: /^(插件页面|顶部导航)$/ })
    .getByRole('button', { name: '复习卡片', exact: true });
}
function child() {
  return until(async () => {
    for (const page of app.context().pages()) {
      if (page === main || page.isClosed()) continue;
      try {
        if (await page.getByRole('heading', { name: '复习卡片', exact: true }).isVisible()) {
          page.setDefaultTimeout(10000);
          return page;
        }
      } catch (error) {
        if (!page.isClosed()) throw error;
      }
    }
  }, '未找到复习卡片的独立 WebContentsView');
}
async function nativeCardState() {
  return app.evaluate(({ BrowserWindow }) => {
    for (const owner of BrowserWindow.getAllWindows()) {
      const view = owner.contentView.children.find((v) => v.webContents?.getTitle() === '复习卡片');
      if (view)
        return {
          visible: view.getVisible(),
          focused: view.webContents.isFocused(),
          hostFocused: owner.webContents.isFocused(),
          windowFocused: owner.isFocused(),
        };
    }
    return { visible: false, focused: false, hostFocused: false, windowFocused: false };
  });
}
async function focusCard() {
  const button = main.getByRole('button', { name: '进入插件内容' });
  // The plugin can render its heading before the host finishes attaching the view
  // and enables the keyboard entry. Wait for both parts of that handoff.
  await until(
    async () => (await button.isEnabled()) && (await nativeCardState()).visible,
    '插件键盘入口尚未就绪',
  );
  await main.bringToFront();
  const host = await app.browserWindow(main);
  try {
    await app.evaluate(({ app }) => app.focus({ steal: true }));
    await host.evaluate((win) => win.focus());
    // On macOS activating the application and making its window key are asynchronous.
    // Transfer focus out of the child view only after the window is ready.
    await until(async () => {
      const state = await nativeCardState();
      if (state.windowFocused && !state.hostFocused)
        await host.evaluate((win) => win.webContents.focus());
      return state.windowFocused && state.hostFocused;
    }, '原生宿主窗口未获得输入焦点').catch(async (cause) => {
      const state = await app.evaluate(({ powerMonitor }) => powerMonitor.getSystemIdleState(60));
      throw new Error('原生宿主窗口未获得输入焦点，系统状态为 ' + state, { cause });
    });
    await button.focus();
    assert.ok(
      await button.evaluate((el) => document.activeElement === el),
      '键盘入口未获得 DOM 焦点',
    );
    await host.evaluate((win) => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    });
  } finally {
    await host.dispose();
  }
  await until(async () => (await nativeCardState()).focused, '宿主的键盘入口未聚焦卡片');
}
// Click in the actual focused child view. CDP alone also targets inactive renderers.
async function clickPlan(page) {
  await focusCard();
  const button = page.getByRole('button', { name: '加入明日复习计划' });
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  assert.ok(box);
  const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  await app.evaluate(({ webContents }, point) => {
    const target = webContents.getFocusedWebContents();
    if (target?.getTitle() !== '复习卡片') throw Error('卡片未获得焦点');
    target.sendInputEvent({ ...point, type: 'mouseMove' });
    target.sendInputEvent({ ...point, type: 'mouseDown', button: 'left', clickCount: 1 });
    target.sendInputEvent({ ...point, type: 'mouseUp', button: 'left', clickCount: 1 });
  }, point);
}
async function screenshot(page, name) {
  if (!process.env.TEACHSHELF_SCREENSHOT_DIR) return;
  await fs.mkdir(process.env.TEACHSHELF_SCREENSHOT_DIR, { recursive: true });
  const output = path.join(process.env.TEACHSHELF_SCREENSHOT_DIR, name + '.png');
  if (page === main) {
    const image = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible());
      return (await win.capturePage()).toPNG().toString('base64');
    });
    await fs.writeFile(output, Buffer.from(image, 'base64'));
  } else await page.screenshot({ path: output });
}
async function legacyAction() {
  const result = await main.evaluate(async () => {
    const api = window.teachshelf;
    const [action] = await api.listPluginActions('plans');
    const { state, workspaceID, root, revision } = await api.snapshot();
    return api.runPluginAction({
      pluginID: action.pluginID,
      packageDigest: action.packageDigest,
      actionID: action.id,
      target: 'plans',
      ids: [state.tasks.find((task) => task.title === '本周复习').id],
      guard: { workspaceID, root, revision },
    });
  });
  assert.match(result, /本周复习/);
}
async function seed() {
  const primary = await Repository.open(library, { create: true });
  try {
    await primary.savePlan({
      title: '本周复习',
      kind: '学习',
      startsAt: '2026-12-08T09:00:00+08:00',
      hasExecutionTime: true,
      isAllDay: false,
    });
    await primary.importTimetable(
      JSON.parse(await fs.readFile(path.join(fixtures, 'other-school-timetable.json'), 'utf8')),
    );
  } finally {
    await primary.close();
  }
  const second = await Repository.open(other, { create: true });
  await second.close();
}

try {
  await seed();
  pack('keygen', '--private-key', key, '--public-key', key + '.pub');
  const cardPackage = await packageExample('flashcards');
  const workbenchPackage = await packageExample('study-workbench');
  const upgrade = await packageExample('flashcards', true);
  await start();
  await layoutLifecycle(workbenchPackage);
  await install(path.join(fixtures, 'legacy-v1-actions.teachshell-plugin'));
  await policy(legacyID, ['plans.selection.read']);
  await install(cardPackage);
  await install(workbenchPackage);
  assert.equal(await cardEntry().count(), 0);
  await policy(cardsID, ['ui.pages', 'storage']);
  await policy(layoutID, allLayout);
  // The settings page remained open while the package service rebuilt its catalog.
  assert.equal(
    await main.locator('.error-toast').count(),
    0,
    '插件设置在换包过程中收到不可用的目录',
  );
  await cardEntry().click();
  let view = await child();
  assert.equal(
    await view.evaluate(() => Boolean(window.teachshelf || window.require || window.process)),
    false,
  );
  await view.getByRole('button', { name: '新建卡片' }).click();
  await view.getByLabel('问题', { exact: true }).fill(sample.question);
  await view.getByLabel('答案', { exact: true }).fill(sample.answer);
  await view.getByRole('button', { name: '保存卡片' }).click();
  await view.getByRole('button', { name: '查看答案' }).focus();
  await view.keyboard.press('Enter');
  await view.getByText(sample.answer, { exact: true }).waitFor();
  assert.equal(await view.locator('.face strong').count(), 0);
  await view.getByRole('button', { name: '记住了' }).click();
  await view.getByText('1 张卡片 · 已掌握 1 张', { exact: true }).waitFor();
  assert.equal(await view.getByRole('button', { name: '加入明日复习计划' }).count(), 0);
  await legacyAction();
  await screenshot(view, 'plugin-flashcards');
  console.log(
    'PASS v2 card authoring, keyboard self-test and optional grants coexist with a prebuilt v1 plugin',
  );

  // A renderer update or restart has to build the example from persisted plugin storage.
  await app.close();
  await start();
  await cardEntry().click();
  view = await child();
  await view.getByText('1 张卡片 · 已掌握 1 张', { exact: true }).waitFor();
  const prior = view;
  const updated = await install(upgrade);
  assert.deepEqual(updated.find((p) => p.manifest.id === cardsID).permissions.sort(), [
    'storage',
    'ui.pages',
  ]);
  await until(() => prior.isClosed(), '更新后旧页面仍存活');
  await policy(cardsID, allCards);
  await cardEntry().click();
  view = await child();
  await view.getByText(sample.question, { exact: true }).waitFor();
  const planCount = () =>
    main.evaluate(async () => (await window.teachshelf.snapshot()).state.tasks.length);
  const before = await planCount();
  for (const response of [0, 1]) {
    await app.evaluate(({ dialog }, response) => {
      globalThis.workbenchPlanPrompt = '';
      dialog.showMessageBox = async (_owner, options) => {
        globalThis.workbenchPlanPrompt = [options.title, options.message, options.detail].join(' ');
        return { response, checkboxChecked: false };
      };
    }, response);
    await clickPlan(view);
    await view
      .getByText(response ? '已加入明日复习计划' : '已取消创建计划', { exact: true })
      .waitFor();
    assert.ok((await app.evaluate(() => globalThis.workbenchPlanPrompt)).includes(sample.question));
    assert.equal(await planCount(), before + response);
  }
  // Hold the native reply so the library or the page can change while it is pending.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (_owner, options) =>
      new Promise((resolve) => {
        globalThis.pendingPlan = {
          signal: options.signal,
          accept: () => resolve({ response: 1, checkboxChecked: false }),
        };
      });
  });
  for (const reason of ['revision', 'hidden']) {
    await clickPlan(view);
    await until(() => app.evaluate(() => !!globalThis.pendingPlan), '计划确认未打开');
    if (reason === 'revision') {
      await main.evaluate(() => window.teachshelf.createCourse({ name: '确认计划期间创建的课程' }));
    } else {
      const host = await app.browserWindow(main);
      try {
        await host.evaluate((win) => win.hide());
        await until(
          () => app.evaluate(() => globalThis.pendingPlan.signal.aborted),
          '隐藏后仍在等待确认',
        );
      } finally {
        await host.evaluate((win) => win.show());
        await host.dispose();
      }
    }
    await app.evaluate(() => {
      globalThis.pendingPlan.accept();
      delete globalThis.pendingPlan;
    });
    const message = reason === 'revision' ? '资料库已变化，请重新确认计划' : '插件页面已隐藏或关闭';
    await view.getByText(message, { exact: true }).waitFor();
    assert.equal(await planCount(), before + 1);
  }
  await app.close();
  await start();
  const persisted = await main.evaluate(
    async () => (await window.teachshelf.snapshot()).state.tasks,
  );
  assert.deepEqual(
    persisted.filter((t) => t.title === '复习：' + sample.question).map((t) => t.content),
    [sample.answer],
  );
  console.log(
    'PASS signed update, confirmed/cancelled plans and invalidation on edits or hiding survive restart correctly',
  );

  await openLayoutPlugin();
  await provider().getByRole('button', { name: '使用主题', exact: true }).click();
  await provider().getByRole('button', { name: '使用动效', exact: true }).click();
  await provider().getByRole('button', { name: '使用工作台布局', exact: true }).click();
  const layout = main.locator('[data-plugin-layout="' + layoutID + '"]');
  await layout.waitFor();
  await main.locator('.plugin-top-navigation').waitFor();
  await main.waitForFunction(
    (id) =>
      document.documentElement.dataset.pluginTheme === id &&
      document.documentElement.dataset.pluginMotion === id,
    layoutID,
  );
  const timetable = layout.locator('[data-workbench-panel="timetable"]');
  const plans = layout.locator('[data-workbench-panel="plans"]');
  await timetable
    .getByRole('button', { name: /下一周|下个月|下一天/ })
    .first()
    .click();
  await plans.getByRole('textbox', { name: '搜索计划' }).fill('本周复习');
  await plans.getByText('本周复习', { exact: true }).first().waitFor();
  await layout.locator('[data-workbench-panel="page:example-flashcards/cards"]').waitFor();
  view = await child();
  await main.emulateMedia({ reducedMotion: 'reduce' });
  const scheme = await main.evaluate(() => document.documentElement.dataset.theme);
  const manifest = JSON.parse(
    await fs.readFile(path.join(examples, 'study-workbench/manifest.json'), 'utf8'),
  );
  const palette = manifest.theme[scheme === 'dark' ? 'dark' : 'light'];
  await view.waitForFunction((background) => {
    const html = document.documentElement;
    return (
      html.dataset.reducedMotion === 'true' &&
      html.style.getPropertyValue('--teachshell-background').toUpperCase() === background
    );
  }, palette.background);
  const colors = await view.evaluate(() => {
    const html = document.documentElement;
    return {
      text: html.style.getPropertyValue('--teachshell-text').toUpperCase(),
      surface: html.style.getPropertyValue('--teachshell-surface').toUpperCase(),
      accent: html.style.getPropertyValue('--teachshell-accent').toUpperCase(),
      bg: getComputedStyle(document.body).backgroundColor,
    };
  });
  assert.equal(colors.text, palette.text);
  assert.equal(colors.surface, palette.surface);
  assert.match(colors.accent, /^#[0-9A-F]{6}$/);
  assert.equal(
    colors.bg,
    'rgb(' +
      palette.background
        .slice(1)
        .match(/../g)
        .map((pair) => parseInt(pair, 16))
        .join(', ') +
      ')',
  );
  assert.equal(
    await main.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue('--plugin-motion-duration')
        .trim(),
    ),
    '180ms',
  );
  await view.getByRole('button', { name: '查看答案' }).click();
  await view.getByText(sample.answer, { exact: true }).waitFor();
  await timetable
    .locator('.week-strip')
    .evaluateAll((strips) =>
      Promise.allSettled(strips.flatMap((el) => el.getAnimations().map((a) => a.finished))),
    );
  await screenshot(main, 'plugin-study-workbench');
  await screenshot(view, 'plugin-workbench-card-pane');

  assert.equal(
    await view.locator('.answer').evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  // Loading an embedded preview in the shell must preserve the separate plugin session.
  await main.evaluate(
    () =>
      new Promise((resolve) => {
        const preview = document.createElement('iframe');
        preview.onload = () => {
          preview.remove();
          resolve();
        };
        preview.srcdoc = '<p>资料预览</p>';
        document.body.append(preview);
      }),
  );
  await view.getByText(sample.answer, { exact: true }).waitFor();
  await focusCard();
  await app.evaluate(({ webContents }) => {
    const current = webContents.getFocusedWebContents();
    current.sendInputEvent({ type: 'keyDown', keyCode: 'F6' });
    current.sendInputEvent({ type: 'keyUp', keyCode: 'F6' });
  });
  await until(async () => (await nativeCardState()).hostFocused, 'F6 未返回宿主');
  await timetable.getByRole('button', { name: '新建计划', exact: true }).click();
  const modal = main.getByRole('dialog');
  await modal.waitFor();
  await until(async () => !(await nativeCardState()).visible, '子视图遮挡了宿主计划编辑器');
  await modal.getByRole('button', { name: '关闭', exact: true }).click();
  await until(async () => (await nativeCardState()).visible, '关闭编辑器后子视图未恢复');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())
      .setSize(1020, 680),
  );
  await plans.getByRole('button', { name: '展开计划' }).click();
  await plans.getByRole('textbox', { name: '搜索计划' }).fill('复习');
  await plans.getByRole('button', { name: '返回分栏' }).click();
  await until(async () => (await nativeCardState()).visible, '窄窗口分栏未恢复');
  await screenshot(main, 'plugin-workbench-1020');
  await main.emulateMedia({ reducedMotion: null });
  await policy(cardsID, ['storage', 'plans.create']);
  await until(() => view.isClosed(), '撤权后旧页面仍存活');
  await timetable.waitFor();
  await plans.waitFor();
  assert.equal(await cardEntry().count(), 0);
  await nativeMenu('恢复默认工作台');
  await layout.waitFor({ state: 'detached' });
  await main.waitForFunction(
    () =>
      !document.documentElement.dataset.pluginTheme &&
      !document.documentElement.dataset.pluginMotion,
  );
  await policy(cardsID, allCards);
  await cardEntry().click();
  view = await child();
  await view.getByText(sample.question, { exact: true }).waitFor();

  await switchLibrary(other);
  await until(() => view.isClosed(), '切库后旧页面仍存活');
  assert.equal(await cardEntry().count(), 0);
  await install(cardPackage);
  await policy(cardsID, ['ui.pages', 'storage']);
  await cardEntry().click();
  view = await child();
  await view.getByText('0 张卡片 · 已掌握 0 张', { exact: true }).waitFor();
  await policy(cardsID, [], false);
  await until(() => view.isClosed(), '停用后旧页面仍存活');
  await switchLibrary(library);
  await cardEntry().click();
  view = await child();
  await view.getByText('1 张卡片 · 已掌握 1 张', { exact: true }).waitFor();
  await legacyAction();
  assert.deepEqual(errors, []);
  console.log(
    'PASS three signed workbench contributions compose, revoke, reset and isolate data by library',
  );
} finally {
  try {
    await app?.close();
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}
