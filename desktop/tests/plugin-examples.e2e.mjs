/** The Browser plugin is unavailable. Exercise the signed SDK examples in real Electron windows. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-examples-')));
const key = path.join(root, 'author.key');
const pack = (args) =>
  execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/package-plugin.mjs', ...args],
    { cwd: desktop, stdio: 'pipe' },
  );
const executable = process.env.TEACHSHELF_EXECUTABLE;
let app, page;
const errors = [];
const examples = path.join(desktop, 'plugin-sdk/examples');

async function installPackage(base) {
  const manifest = JSON.parse(await fs.readFile(path.join(base, 'manifest.json'), 'utf8'));
  const file = path.join(root, manifest.id + '.teachshell-plugin');
  const args = [
    'pack',
    '--manifest',
    path.join(base, 'manifest.json'),
    '--code',
    path.join(base, 'plugin.js'),
    '--private-key',
    key,
    '--publisher',
    'SDK example',
    '--output',
    file,
  ];
  if ((await fs.readdir(base)).includes('adapter.json'))
    args.push('--adapter', path.join(base, 'adapter.json'));
  pack(args);
  return installSignedPackage(file, manifest);
}

async function installSignedPackage(file, manifest) {
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, file);
  const plugins = await page.evaluate(() => window.teachshelf.installPlugin());
  assert.equal(plugins.find((p) => p.manifest.id === manifest.id)?.enabled, false);
  return manifest;
}

async function testPluginSettingsShortcut() {
  await appearance('light', 1260, 800);
  const sidebar = page.locator('.sidebar');
  const row = sidebar.getByRole('navigation', { name: '工作区', exact: true });
  const assistant = sidebar.getByRole('button', { name: 'AI 助手', exact: true });
  const entry = sidebar.getByRole('button', { name: '插件设置', exact: true });
  const buttons = row.getByRole('button');
  const normal = ['今日', '资料', '计划', '作业'];
  const labels = async () => (await buttons.allTextContents()).map((label) => label.trim());
  assert.deepEqual(await labels(), normal);
  await assistant.waitFor();
  const base = path.join(examples, 'plugin-settings-shortcut');
  const manifest = JSON.parse(await fs.readFile(path.join(base, 'manifest.json'), 'utf8'));
  const file = path.join(base, manifest.id + '-' + manifest.version + '.teachshell-plugin');
  const signed = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(signed.manifest, manifest);
  assert.equal(signed.code, await fs.readFile(path.join(base, 'plugin.js'), 'utf8'));
  await installSignedPackage(file, manifest);
  await grant(manifest, []);
  assert.equal(await entry.count(), 0);
  await grant(manifest, manifest.permissions);
  await entry.waitFor();
  assert.deepEqual(await labels(), normal);

  const resize = page.getByRole('separator', { name: '调整侧栏宽度' });
  async function checkLabelMargins() {
    const margins = await row.evaluate((nav) => {
      const pane = nav.closest('.sidebar');
      const start = pane.getBoundingClientRect().left + pane.clientLeft;
      const range = document.createRange();
      range.selectNodeContents(nav.firstElementChild.querySelector('span'));
      const left = range.getBoundingClientRect().left - start;
      range.selectNodeContents(nav.lastElementChild.querySelector('span'));
      return [left, start + pane.clientWidth - range.getBoundingClientRect().right];
    });
    assert.ok(Math.abs(margins[0] - margins[1]) < 1, `Unbalanced label margins: ${margins}`);
  }
  for (const key of ['Home', 'End']) {
    await resize.press(key);
    const boxes = await buttons.evaluateAll((items) =>
      items.map((item) => {
        const { width, top } = item.getBoundingClientRect();
        return { width, top, fits: item.scrollWidth <= item.clientWidth + 1 };
      }),
    );
    assert.ok(boxes.every((box) => box.fits && box.top === boxes[0].top));
    assert.ok(
      Math.max(...boxes.map((box) => box.width)) - Math.min(...boxes.map((box) => box.width)) <= 1,
    );
    const top = await row.boundingBox();
    const ai = await assistant.boundingBox();
    const courses = await sidebar.locator('.course-list').boundingBox();
    const plugin = await entry.boundingBox();
    assert.ok(ai.y >= top.y + top.height && ai.width > boxes[0].width * 3);
    assert.ok(plugin.y >= courses.y + courses.height && plugin.y > ai.y);
    assert.ok(await entry.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await checkLabelMargins();
  }
  // Simulate a narrower fallback font without depending on the runner's installed fonts.
  const narrow = await page.addStyleTag({
    content: '.workspace-actions button { letter-spacing: -2.75px; }',
  });
  try {
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        }),
    );
    await checkLabelMargins();
  } finally {
    await narrow.evaluate((el) => el.remove());
  }
  await entry.click();
  const manager = page.getByRole('region', { name: '插件管理' });
  const shortcut = manager.locator(`button[data-plugin-entry="${manifest.id}"]`);
  const card = manager.locator(`article[data-plugin-id="${manifest.id}"]`);
  await shortcut.locator('.plugin-icon svg').waitFor();
  assert.equal(await manager.locator('article[data-plugin-id]').count(), 0);
  assert.equal(
    await page.getByRole('tab', { name: '插件', exact: true }).getAttribute('aria-selected'),
    'true',
  );
  const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR;
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await page.locator('.appearance-curtain').waitFor({ state: 'hidden' });
    await sidebar.screenshot({ path: path.join(evidence, 'plugin-settings-shortcut.png') });
    await page.screenshot({ path: path.join(evidence, 'plugin-settings-manager.png') });
  }
  await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
  await entry.focus();
  await entry.press('Enter');
  await manager.getByRole('button', { name: '安装或更新插件…' }).waitFor();
  await shortcut.click();
  await card.getByRole('tab', { name: '详情', selected: true }).waitFor();
  assert.ok((await card.innerText()).includes(signed.publisher.name));
  if (evidence) await page.screenshot({ path: path.join(evidence, 'plugin-shortcut-details.png') });
  const settings = card.getByRole('tab', { name: '设置', exact: true });
  await settings.click();
  const icons = card.getByRole('group', { name: '入口图标' });
  async function checkIcon(name) {
    const choice = icons.getByRole('button', { name, pressed: true });
    await choice.waitFor();
    assert.equal(await entry.locator('svg').innerHTML(), await choice.locator('svg').innerHTML());
  }
  await checkIcon('拼图');
  assert.equal(await icons.getByRole('button').count(), 3);
  const defaultIcon = await entry.locator('svg').innerHTML();
  await icons.getByRole('button', { name: '滑块' }).click();
  await checkIcon('滑块');
  await icons.getByRole('button', { name: '齿轮' }).click();
  await checkIcon('齿轮');
  assert.notEqual(await entry.locator('svg').innerHTML(), defaultIcon);
  if (evidence)
    await page.screenshot({ path: path.join(evidence, 'plugin-shortcut-settings.png') });
  const back = manager.getByRole('button', { name: '返回插件列表' });
  await entry.click();
  await manager.locator('button[data-plugin-entry="nju-teaching"]').click();
  await manager.getByRole('tab', { name: '设置', exact: true }).click();
  assert.equal(await manager.getByRole('group', { name: '入口图标' }).count(), 0);
  await back.click();
  await page.reload();
  await entry.click();
  await shortcut.click();
  await settings.click();
  await checkIcon('齿轮');
  const permission = card.getByRole('checkbox', { name: '添加快捷导航入口' });
  await permission.uncheck();
  await entry.waitFor({ state: 'detached' });
  await permission.check();
  await checkIcon('齿轮');
  await icons.getByRole('button', { name: '拼图' }).click();
  await checkIcon('拼图');
  assert.equal(await entry.locator('svg').innerHTML(), defaultIcon);
  await card.getByRole('button', { name: '停用' + manifest.name }).click();
  await entry.waitFor({ state: 'detached' });
  assert.deepEqual(await labels(), normal);
  await assistant.waitFor();
  console.log(
    'PASS signed shortcut opens the catalog, keeps its icon setting independent, and supports revocation and disable',
  );
}

function grant(manifest, permissions) {
  return page.evaluate(
    ({ id, hosts, permissions }) =>
      window.teachshelf.setPluginPolicy(id, {
        enabled: true,
        hosts,
        permissions,
      }),
    { id: manifest.id, hosts: manifest.allowedHosts, permissions },
  );
}

async function seedSelection() {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  try {
    await repo.createCourse({ name: '程序设计', colorHex: '#425D75' });
    const courseID = repo.state.courses[0].id;
    const files = ['讲义.txt', '习题.txt'].map((name) => path.join(root, name));
    for (const file of files) await fs.writeFile(file, 'test');
    await repo.importFiles(files, { courseID, category: '课件', copy: true });
    await repo.savePlan({
      title: '复习第 3 章',
      content: '未共享的正文',
      kind: '学习',
      courseID,
      startsAt: '2026-06-01T09:00:00+08:00',
      hasExecutionTime: true,
      isAllDay: false,
    });
    return { fileIDs: repo.state.materials.map((m) => m.id), planID: repo.state.tasks[0].id };
  } finally {
    await repo.close();
  }
}
async function appearance(mode, width, height) {
  const window = await app.browserWindow(page);
  const contentWidth = await window.evaluate(
    (win, size) => {
      win.setBounds(size);
      win.show();
      win.focus();
      return win.getContentBounds().width;
    },
    { width, height },
  );
  await page.evaluate(async (appearance) => {
    const { root, revision } = await window.teachshelf.snapshot();
    await window.teachshelf.saveAppearance({ appearance }, { root, revision });
  }, mode);
  await page.waitForFunction(
    ({ mode, width }) =>
      document.documentElement.dataset.theme === mode &&
      innerWidth === width &&
      !document.querySelector('.appearance-curtain'),
    { mode, width: contentWidth },
  );
}
async function recordDialog(name, locator) {
  assert.ok(
    await locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.left >= 0 &&
        r.top >= 0 &&
        r.right <= innerWidth + 1 &&
        r.bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1
      );
    }),
    'The action dialog fits the window',
  );
  const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR;
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, name + '.png') });
  }
}
async function testSelectionExample({ fileIDs, planID }) {
  const manifest = await installPackage(path.join(examples, 'selection-summary'));
  const list = (target) =>
    page.evaluate((target) => window.teachshelf.listPluginActions(target), target);
  const run = (request) => page.evaluate((r) => window.teachshelf.runPluginAction(r), request);
  const currentGuard = () =>
    page.evaluate(async () => {
      const { workspaceID, root, revision } = await window.teachshelf.snapshot();
      return { workspaceID, root, revision };
    });
  const dialog = page.getByRole('dialog', { name: '插件操作', exact: true });
  const entry = page.getByRole('menuitem', { name: '插件操作…', exact: true });
  await appearance('light', 1260, 800);
  await page.locator('.sidebar').getByRole('button', { name: '全部资料', exact: true }).click();
  const file = (id) => page.locator('[data-browser-id="' + id + '"]');
  await file(fileIDs[0]).click({ button: 'right' });
  await page.getByRole('menu', { name: '资料操作' }).waitFor();
  assert.equal(await entry.count(), 0);
  await page.keyboard.press('Escape');
  assert.deepEqual(await list('plans'), []);
  assert.deepEqual(await list('materials'), []);
  await grant(manifest, ['materials.selection.read']);
  const [files] = await list('materials');
  assert.equal(files.id, 'file-list');
  assert.deepEqual(await list('plans'), []);
  await assert.rejects(
    run({
      pluginID: manifest.id,
      packageDigest: files.packageDigest,
      actionID: files.id,
      target: 'materials',
      ids: [planID],
      guard: await currentGuard(),
    }),
    /重新选择/,
  );
  assert.equal(
    await page.evaluate(
      async (id) =>
        (await window.teachshelf.listPlugins()).find((p) => p.manifest.id === id).status,
      manifest.id,
    ),
    'inactive',
  );
  await file(fileIDs[0]).click();
  await file(fileIDs[1]).click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
  await file(fileIDs[0]).click({ button: 'right' });
  await entry.click();
  await dialog.getByRole('button', { name: /生成资料清单/ }).click();
  const output = dialog.getByRole('textbox', { name: '操作结果' });
  await output.waitFor();
  assert.deepEqual(
    (await output.inputValue()).split('\n').sort(),
    ['讲义.txt · 课件 · 4 B', '习题.txt · 课件 · 4 B'].sort(),
  );
  await recordDialog('plugin-material-actions-light', dialog);
  const request = {
    pluginID: manifest.id,
    packageDigest: files.packageDigest,
    target: 'materials',
    actionID: files.id,
    ids: fileIDs,
    guard: await currentGuard(),
  };
  await assert.rejects(
    run({ ...request, target: 'plans', actionID: 'study-list', ids: [planID] }),
    /未授权/,
  );
  await assert.rejects(run({ ...request, packageDigest: '0'.repeat(64) }), /重新打开/);
  await assert.rejects(
    run({
      ...request,
      guard: { ...request.guard, workspaceID: '12345678-1234-4123-8123-123456789012' },
    }),
    /重新选择/,
  );
  await page.evaluate(
    (id) => window.teachshelf.updateMaterial(id, { notes: '新的私有备注' }),
    fileIDs[0],
  );
  await dialog.waitFor({ state: 'hidden' });
  await assert.rejects(run(request), /重新选择/);
  await grant(manifest, ['plans.selection.read']);
  await assert.rejects(run({ ...request, guard: await currentGuard() }), /未授权/);
  assert.deepEqual(await list('materials'), []);
  await appearance('dark', 1020, 680);
  await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
  await page.getByRole('button', { name: '计划列表视图', exact: true }).click();
  await page
    .locator('[data-plan-id="' + planID + '"] .plan-date')
    .first()
    .click({ button: 'right' });
  await entry.click();
  await dialog.getByRole('button', { name: /生成计划清单/ }).click();
  await output.waitFor();
  assert.equal(await output.inputValue(), '[进行中] 复习第 3 章 · 程序设计');
  await recordDialog('plugin-plan-actions-dark', dialog);
  await grant(manifest, []);
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await list('plans'), []);
  const planList = page.getByRole('dialog', { name: '计划列表', exact: true });
  await planList.getByRole('button', { name: '关闭', exact: true }).click();
  await planList.waitFor({ state: 'hidden' });
  console.log(
    'PASS signed material and plan actions support independent grants, multi-selection, stale guards, revocation and two window sizes',
  );
}
async function testPendingAction(fileID, scope) {
  const directory = path.join(root, 'action-fixture');
  await fs.mkdir(directory);
  const manifest = {
    id: 'action-timing',
    name: '交互验证',
    description: '测试使用的异步操作',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['materials.selection.read', 'storage'],
    allowedHosts: [],
    actions: ['changed', 'revoked', 'oversize', 'text'].map((id) => ({
      id,
      title: id,
      target: 'materials',
    })),
  };
  await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest));
  await fs.writeFile(
    path.join(directory, 'plugin.js'),
    `
    let storage;
    globalThis.teachshellPlugin = {
      activate(context) { storage = context.storage; },
      async runAction({actionID}) {
        if (actionID === 'oversize') return '字'.repeat(6000);
        if (actionID === 'text') return '<b>纯文本</b>';
        await storage.set('running', actionID);
        await new Promise(resolve => setTimeout(resolve, 1500));
        return 'old result';
      }
    };`,
  );
  await installPackage(directory);
  await grant(manifest, manifest.permissions);
  const [choice] = await page.evaluate(() => window.teachshelf.listPluginActions('materials'));
  const start = (id) =>
    page.evaluate(
      async ({ id, fileID, choice }) => {
        const { root, revision, workspaceID } = await window.teachshelf.snapshot();
        window.pendingPluginResult = window.teachshelf
          .runPluginAction({
            pluginID: choice.pluginID,
            packageDigest: choice.packageDigest,
            target: 'materials',
            actionID: id,
            ids: [fileID],
            guard: { root, revision, workspaceID },
          })
          .then(
            (text) => ({ text }),
            (error) => ({ error: error.message }),
          );
      },
      { id, fileID, choice },
    );
  const result = () => page.evaluate(() => window.pendingPluginResult);
  await start('oversize');
  assert.match((await result()).error, /16 KiB/);
  await start('text');
  assert.deepEqual(await result(), { text: '<b>纯文本</b>' });
  for (const id of ['changed', 'revoked']) {
    await start(id);
    const marker = path.join(root, 'app-data/Plugins', scope, 'storage-' + manifest.id + '.json');
    const deadline = Date.now() + 5000;
    for (;;) {
      try {
        if (JSON.parse(await fs.readFile(marker, 'utf8')).running === id) break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      assert.ok(Date.now() < deadline, 'The fixture action did not start');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (id === 'changed')
      await page.evaluate(
        (id) => window.teachshelf.updateMaterial(id, { notes: '运行期间的编辑' }),
        fileID,
      );
    else await grant(manifest, ['storage']);
    const outcome = await result();
    assert.equal(outcome.text, undefined);
    assert.match(outcome.error, id === 'changed' ? /重新选择/ : /插件已停用/);
  }
  console.log(
    'PASS action result quota, plain text, and revocation or library edits during an in-flight command',
  );
}

try {
  const selection = await seedSelection();
  pack(['keygen', '--private-key', key, '--public-key', key + '.pub']);
  app = await _electron.launch({
    executablePath: executable ?? electron,
    args: executable ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.app-body').waitFor();
  assert.match(await page.title(), /Teachshell/);
  const school = await installPackage(path.join(examples, 'external-school'));
  const { root: library } = await page.evaluate(() => window.teachshelf.snapshot());
  const scope = createHash('sha256').update(library).digest('hex');
  const storagePath = path.join(root, 'app-data/Plugins', scope, 'storage-' + school.id + '.json');
  const term = JSON.parse(
    await fs.readFile(path.join(desktop, 'tests/fixtures/other-school-timetable.json'), 'utf8'),
  );
  await app.evaluate(
    async ({ session }, { partition, term }) => {
      await session
        .fromPartition(partition)
        .protocol.handle(
          'https',
          () =>
            new Response(
              '<!doctype html><body><div data-timetable="' +
                JSON.stringify(term).replaceAll('&', '&amp;').replaceAll('"', '&quot;') +
                '"></div></body>',
              { headers: { 'content-type': 'text/html; charset=utf-8' } },
            ),
        );
    },
    { partition: 'teachshelf-' + scope.slice(0, 16) + '-' + school.id, term },
  );
  await grant(
    school,
    school.permissions.filter((p) => p !== 'storage'),
  );
  const preview = await page.evaluate(async (id) => {
    const school = (await window.teachshelf.listWebsiteAdapters()).find((a) => a.id === id);
    await window.teachshelf.openWebsite(school.entryURL, id);
    return window.teachshelf.inspectWebsite(id);
  }, school.id);
  assert.deepEqual(preview.data, term);
  assert.ok(preview.proposalID);
  const imported = await page.evaluate(
    (id) => window.teachshelf.importTimetable(id),
    preview.proposalID,
  );
  assert.equal(imported.summary.meetingsImported, 1);
  await assert.rejects(fs.access(storagePath), { code: 'ENOENT' });
  await grant(school, school.permissions);
  await page.evaluate((id) => window.teachshelf.retryPlugin(id), school.id);
  assert.equal(JSON.parse(await fs.readFile(storagePath, 'utf8')).activations, 1);
  console.log(
    'PASS official school example imports with timetable permissions alone and counts activations only when storage is granted',
  );
  await testSelectionExample(selection);
  await testPendingAction(selection.fileIDs[0], scope);
  await testPluginSettingsShortcut();
  assert.deepEqual(errors, []);
} finally {
  try {
    await app?.close();
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}
