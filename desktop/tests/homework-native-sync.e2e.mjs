/** Exercise real Electron, disk files and IPC. Isolate clipboard writes in background runs. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { HomeworkService } from '../electron/services/resource/homework.ts';
import { openWorkspace } from './workspace-navigation.mjs';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-homework-ui-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({ name: '作业交互课程' });
const cid = repo.state.courses[0].id;
const service = new HomeworkService(() => repo);
const base = (await service.list(cid)).root;
await fs.mkdir(path.join(base, '子目录'));
await fs.writeFile(path.join(base, '子目录/内部.txt'), 'nested');
for (const name of ['A答案.txt', 'B答案.txt', 'C答案.txt'])
  await fs.writeFile(path.join(base, name), name);
const sourceFolder = path.join(root, '待导入目录');
await fs.mkdir(sourceFolder);
await fs.writeFile(path.join(sourceFolder, '成果.txt'), 'original-folder-bytes');
const dragFile = path.join(root, '拖入文件.txt'),
  dragFolder = path.join(root, '拖入目录');
await fs.writeFile(dragFile, 'drag-file-bytes');
await fs.mkdir(dragFolder);
await fs.writeFile(path.join(dragFolder, '附件.txt'), 'drag-folder-bytes');
const mount = path.join(root, '外部挂载');
await fs.mkdir(mount);
await fs.writeFile(path.join(mount, '外部答案.txt'), 'external');
await repo.close();
let app, page;
const checks = [],
  errors = [];
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const row = (name) =>
  page.locator('.homework-row').filter({ has: page.getByRole('button', { name, exact: true }) });
const button = (name) => page.getByRole('button', { name, exact: true });
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function idle() {
  await page.waitForFunction(() => !document.querySelector('.homework-list [role="status"]'));
}
async function clipboardEquals(expected) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if ((await app.evaluate(({ clipboard }) => clipboard.readText())) === expected) return;
    await page.waitForTimeout(25);
  }
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), expected);
}
async function capture(name) {
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.ok(await page.locator('.homework-workspace:visible').count());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(evidence, 'homework-' + name + '.png') });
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
  if (process.env.TEACHSHELL_BACKGROUND_TEST === '1') {
    // Keep the copy commands, IPC and path validation intact without touching the desktop.
    await app.evaluate(({ clipboard }) => {
      let text = '';
      const write = (value) => {
        text = value;
      };
      const read = () => text;
      clipboard.writeText = write;
      clipboard.readText = read;
      if (clipboard.writeText !== write || clipboard.readText !== read)
        throw new Error('Cannot isolate the background test clipboard');
    });
  }
  await app.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 });
    globalThis.homeworkOpened = [];
    globalThis.homeworkRevealed = [];
    shell.openPath = async (file) => {
      globalThis.homeworkOpened.push(file);
      return '';
    };
    shell.showItemInFolder = (file) => globalThis.homeworkRevealed.push(file);
  });
  await openWorkspace(page, '作业文件夹');
  await page.getByLabel('作业所属课程').selectOption(cid);
  await row('A答案.txt').waitFor();
  await check(
    'Single click selects; double click enters a folder and Command/Control-Up returns without writing',
    async () => {
      await button('子目录').click();
      assert.equal(await row('子目录').getAttribute('aria-selected'), 'true');
      assert.equal(await row('A答案.txt').count(), 1);
      await button('子目录').dblclick();
      await row('内部.txt').waitFor();
      await button('复制文件夹路径').click();
      await clipboardEquals(path.join(base, '子目录'));
      assert.equal(
        await app.evaluate(({ clipboard }) => clipboard.readText()),
        path.join(base, '子目录'),
      );
      await button('内部.txt').focus();
      await page.keyboard.press(mod + '+ArrowUp');
      await row('A答案.txt').waitFor();
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 0);
    },
  );
  await check(
    'Multi-selection retains context selection and copies exact real paths in visible order',
    async () => {
      await button('A答案.txt').click();
      await button('B答案.txt').click({ modifiers: [mod] });
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 2);
      await row('A答案.txt').click({ button: 'right' });
      await page.getByRole('menu', { name: '作业项目操作' }).waitFor();
      await capture('multi-selection-menu');
      await page.getByRole('menuitem', { name: '复制路径', exact: true }).click();
      await clipboardEquals(['A答案.txt', 'B答案.txt'].map((n) => path.join(base, n)).join('\n'));
      await page.waitForFunction(() =>
        document.querySelector('.statusbar')?.textContent?.includes('作业路径已复制'),
      );
      assert.equal(
        await app.evaluate(({ clipboard }) => clipboard.readText()),
        ['A答案.txt', 'B答案.txt'].map((n) => path.join(base, n)).join('\n'),
      );
      assert.match(await page.locator('.homework-location').innerText(), /已选择 2 个项目/);
      await row('A答案.txt').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '打开', exact: true }).click();
      for (
        let i = 0;
        i < 200 && (await app.evaluate(() => globalThis.homeworkOpened.length)) < 2;
        i++
      )
        await page.waitForTimeout(25);
      assert.deepEqual(
        await app.evaluate(() => globalThis.homeworkOpened),
        ['A答案.txt', 'B答案.txt'].map((n) => path.join(base, n)),
      );
    },
  );
  await check(
    'Keyboard range selection grows and shrinks, context menus dismiss, and row actions keep their own keys',
    async () => {
      await button('A答案.txt').click();
      await page.keyboard.press('Shift+ArrowDown');
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 2);
      await page.keyboard.press('Shift+ArrowDown');
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 3);
      await page.keyboard.press('Shift+ArrowUp');
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 2);
      await page.keyboard.press('Shift+F10');
      await page.getByRole('menu', { name: '作业项目操作' }).waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('menu', { name: '作业项目操作' }).waitFor({ state: 'hidden' });
      await page.keyboard.press(mod + '+a');
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 4);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.homework-row[aria-selected="true"]').count(), 0);
      await button('重命名 A答案.txt').focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog', { name: '重命名', exact: true }).waitFor();
      await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
      assert.equal((await app.evaluate(() => globalThis.homeworkOpened)).length, 2);
      await button('子目录').click();
      await page.keyboard.press('Enter');
      await row('内部.txt').waitFor();
      await page.getByLabel('搜索当前作业文件夹').fill('内部');
      await page.getByLabel('搜索当前作业文件夹').press(mod + '+ArrowUp');
      assert.equal(
        await row('内部.txt').count(),
        1,
        'Text editing must keep normal native shortcuts',
      );
      await button('上一级文件夹').click();
      await row('A答案.txt').waitFor();
      assert.equal(await page.getByLabel('搜索当前作业文件夹').inputValue(), '');
    },
  );
  await check(
    'Folder import uses a directory chooser and copies nested bytes without altering the source',
    async () => {
      await app.evaluate(({ dialog }, source) => {
        dialog.showOpenDialog = async (_window, options) => {
          if (!options.properties.includes('openDirectory'))
            throw Error('Expected directory dialog');
          return { canceled: false, filePaths: [source] };
        };
      }, sourceFolder);
      await button('导入文件夹').click();
      await row('待导入目录').waitFor();
      assert.equal(
        await fs.readFile(path.join(base, '待导入目录/成果.txt'), 'utf8'),
        'original-folder-bytes',
      );
      assert.equal(
        await fs.readFile(path.join(sourceFolder, '成果.txt'), 'utf8'),
        'original-folder-bytes',
      );
    },
  );
  await check(
    'Chromium file-and-directory drop imports actual OS files through preload into the current folder',
    async () => {
      await button('子目录').dblclick();
      await row('内部.txt').waitFor();
      const cdp = await page.context().newCDPSession(page);
      const box = await page.getByRole('grid', { name: '作业项目' }).boundingBox();
      const data = { items: [], files: [dragFile, dragFolder], dragOperationsMask: 1 };
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, data };
      await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...point });
      await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...point });
      await page.locator('.homework-list.drop-active').waitFor();
      await capture('drop-feedback');
      await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...point });
      await row('拖入文件.txt').waitFor();
      await row('拖入目录').waitFor();
      assert.equal(
        await fs.readFile(path.join(base, '子目录/拖入文件.txt'), 'utf8'),
        'drag-file-bytes',
      );
      assert.equal(
        await fs.readFile(path.join(base, '子目录/拖入目录/附件.txt'), 'utf8'),
        'drag-folder-bytes',
      );
      assert.equal(await fs.readFile(dragFile, 'utf8'), 'drag-file-bytes');
      assert.equal(await page.locator('.homework-list.drop-active').count(), 0);
      await cdp.detach();
      await button('上一级文件夹').click();
      await row('A答案.txt').waitFor();
    },
  );
  await check(
    'Invalid and stale copy requests preserve the clipboard; mounted files copy their real external paths',
    async () => {
      const stale = await snapshot();
      await page.evaluate((id) => window.teachshelf.updateCourse(id, { teacher: '并发更新' }), cid);
      await row('A答案.txt').waitFor();
      await idle();
      await app.evaluate(({ clipboard }) => clipboard.writeText('keep clipboard'));
      for (const [paths, guard] of [
        [['A答案.txt'], { root: stale.root, revision: stale.revision }],
        [['../private'], { root: stale.root, revision: (await snapshot()).revision }],
        [['A答案.txt'], { root: root + '/wrong', revision: (await snapshot()).revision }],
      ]) {
        const rejected = await page.evaluate(
          async ({ cid, paths, guard }) => {
            try {
              await window.teachshelf.copyHomeworkPaths(cid, paths, guard);
              return false;
            } catch {
              return true;
            }
          },
          { cid, paths, guard },
        );
        assert.equal(rejected, true);
        assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'keep clipboard');
      }
      await app.evaluate(({ dialog }, directory) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
      }, mount);
      await button('挂载目录').click();
      await row('外部答案.txt').waitFor();
      await row('外部答案.txt').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '复制路径', exact: true }).click();
      await clipboardEquals(path.join(mount, '外部答案.txt'));
      await page.waitForFunction(() =>
        document.querySelector('.statusbar')?.textContent?.includes('作业路径已复制'),
      );
      assert.equal(
        await app.evaluate(({ clipboard }) => clipboard.readText()),
        path.join(mount, '外部答案.txt'),
      );
      assert.equal(await fs.readFile(path.join(mount, '外部答案.txt'), 'utf8'), 'external');
    },
  );
  await check(
    'Minimum dark layout keeps selection, import controls and context menus reachable',
    async () => {
      await page.evaluate(async () => {
        const snapshot = await window.teachshelf.snapshot();
        await window.teachshelf.saveAppearance(
          { appearance: 'dark' },
          { root: snapshot.root, revision: snapshot.revision },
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
      await row('外部答案.txt').waitFor();
      await row('外部答案.txt').click({ button: 'right' });
      const menu = page.getByRole('menu', { name: '作业项目操作' });
      await menu.waitFor();
      const rect = await menu.boundingBox();
      assert.ok(
        rect.x >= 0 &&
          rect.y >= 0 &&
          rect.x + rect.width <= (await page.evaluate(() => innerWidth)),
      );
      assert.ok(rect.y + rect.height <= (await page.evaluate(() => innerHeight)));
      await capture('minimum-dark');
      await page.keyboard.press('Escape');
    },
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, 'homework-native-sync.json'),
    JSON.stringify({ checks, errors }, null, 2),
  );
  console.log('PASS', checks.length, 'homework native interaction checks');
} catch (error) {
  if (page)
    await page.screenshot({ path: path.join(evidence, 'homework-failure.png') }).catch(() => {});
  throw error;
} finally {
  if (app) await app.close();
}
