/** Browser plugin not available. Real Electron UI/IPC with disposable backup directories. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { DataUpgradeService } from '../electron/services/update/data-upgrade.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-restore-ui-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
await fs.mkdir(evidence, { recursive: true });
const live = await Repository.open(path.join(root, 'library'), { create: true });
const source = await Repository.open(path.join(root, 'source'), { create: true });
await live.createCourse({ name: '恢复前课程' });
await source.createCourse({ name: '备份中的课程' });
const oldFile = path.join(root, '恢复前资料.txt'),
  backupFile = path.join(root, '备份中的资料.txt');
await fs.writeFile(oldFile, 'Original file retained in History.');
await fs.writeFile(backupFile, 'Restored actual file bytes.');
await live.importFiles([oldFile], { courseID: live.state.courses[0].id });
await source.importFiles([backupFile], { courseID: source.state.courses[0].id });
const original = live.state,
  backup = path.join(root, '完整备份.teachshelfbackup');
await fs.writeFile(
  path.join(source.root, '.desktop-chat.json'),
  JSON.stringify({
    version: 1,
    messages: [{ id: 'fixture', role: 'assistant', content: '备份中的聊天', createdAt: 1 }],
    wire: [],
  }),
);
await source.backup(backup);
await source.close();
// A managed file disappeared while the application was closed, before the next upgrade.
await fs.unlink(path.join(source.root, source.state.materials[0].storedPath));
const upgradeSettings = path.join(root, 'upgrade-settings');
await fs.mkdir(upgradeSettings);
const upgrades = new DataUpgradeService(upgradeSettings, '0.3.24');
const upgradeBackup = path.join(await upgrades.backup(source.root), 'Library');
await live.close();
const backupIndex = await fs.readFile(path.join(backup, 'library.json'), 'utf8');
let app, page;
const errors = [],
  checks = [];
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
async function launch() {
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
}
async function dialogs(response = 1, file = backup, canceled = false) {
  await app.evaluate(
    ({ dialog }, { response, file, canceled }) => {
      globalThis.restoreDialogCount = 0;
      dialog.showOpenDialog = async () => {
        globalThis.restoreDialogCount++;
        return { canceled, filePaths: canceled ? [] : [file] };
      };
      globalThis.restoreDetail = '';
      dialog.showMessageBox = async (_window, options) => {
        globalThis.restoreDetail = options.detail;
        return { response, checkboxChecked: false };
      };
    },
    { response, file, canceled },
  );
}
async function settings(tab = '备份') {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await page.getByRole('tab', { name: tab, exact: true }).click();
}
const restore = () => page.getByRole('button', { name: '还原备份…', exact: true });
try {
  await launch();
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  await settings('AI 助手');
  await check(
    'Unsaved model drafts guard restore before a native directory chooser opens',
    async () => {
      await dialogs();
      await page.getByLabel('模型名称', { exact: true }).fill('尚未保存的模型');
      await page.getByRole('tab', { name: '备份', exact: true }).click();
      await restore().click();
      const warning = page.getByRole('dialog', { name: '丢弃未保存的设置？', exact: true });
      await warning.getByRole('button', { name: '取消', exact: true }).click();
      assert.equal(await app.evaluate(() => globalThis.restoreDialogCount), 0);
      await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
      assert.equal(
        await page.getByLabel('模型名称', { exact: true }).inputValue(),
        '尚未保存的模型',
      );
      await page.getByRole('button', { name: '还原模型设置', exact: true }).click();
      await page.getByRole('tab', { name: '备份', exact: true }).click();
    },
  );
  await check(
    'Cancelling backup choice or native confirmation preserves the exact library',
    async () => {
      const before = await snapshot();
      for (const canceled of [true, false]) {
        await dialogs(0, backup, canceled);
        await restore().click();
        await page.waitForFunction(() => !document.querySelector('.statusbar .spinning'));
        assert.equal((await snapshot()).revision, before.revision);
        assert.match(await page.locator('.statusbar').innerText(), /已取消还原备份/);
      }
    },
  );
  await check('Stale restore requests cannot replace later edits', async () => {
    const stale = await snapshot();
    await page.evaluate(() => window.teachshelf.createCourse({ name: '稍后新增课程' }));
    await dialogs();
    const rejected = await page.evaluate(
      async (guard) => {
        try {
          await window.teachshelf.restoreLibrary(guard);
          return false;
        } catch {
          return true;
        }
      },
      { root: stale.root, revision: stale.revision },
    );
    assert.equal(rejected, true);
    assert.equal((await snapshot()).state.courses.length, 2);
  });
  await check(
    'Upgrade restore warns about pre-existing omissions before replacing anything',
    async () => {
      const before = await snapshot();
      await dialogs(0, upgradeBackup);
      await restore().click();
      await page.waitForFunction(() => !document.querySelector('.statusbar .spinning'));
      assert.match(
        await app.evaluate(() => globalThis.restoreDetail),
        /备份时已有 1 份库内资料缺失/,
      );
      assert.equal((await snapshot()).revision, before.revision);
      assert.match(await page.locator('.statusbar').innerText(), /已取消还原备份/);
    },
  );
  await check(
    'Restore updates visible courses, real files and chat while retaining old content in History',
    async () => {
      await dialogs();
      await restore().click();
      await page
        .locator('.course-list')
        .getByRole('button', { name: '备份中的课程', exact: true })
        .waitFor();
      const restored = await snapshot();
      assert.equal(restored.root, path.join(root, 'library'));
      assert.equal(restored.state.courses.length, 1);
      assert.equal(
        await fs.readFile(path.join(restored.root, restored.state.materials[0].storedPath), 'utf8'),
        'Restored actual file bytes.',
      );
      const history = (await fs.readdir(path.join(restored.root, 'History'))).find((n) =>
        n.startsWith('Restore-'),
      );
      assert.ok(history);
      assert.equal(
        await fs.readFile(
          path.join(restored.root, 'History', history, original.materials[0].storedPath),
          'utf8',
        ),
        'Original file retained in History.',
      );
      assert.equal(
        (await page.evaluate(() => window.teachshelf.chatHistory()))[0].content,
        '备份中的聊天',
      );
      assert.equal(await fs.readFile(path.join(backup, 'library.json'), 'utf8'), backupIndex);
      await page.screenshot({ path: path.join(evidence, 'backup-restored-library.png') });
    },
  );
  await check('Damaged backups fail visibly and the live library remains writable', async () => {
    const invalid = path.join(root, 'invalid-backup');
    await fs.mkdir(invalid);
    await fs.writeFile(path.join(invalid, 'library.json'), '{}');
    await settings();
    await dialogs(1, invalid);
    const before = await snapshot();
    await restore().click();
    await page.getByRole('alert').waitFor();
    assert.equal((await snapshot()).revision, before.revision);
    await page.evaluate(() => window.teachshelf.createCourse({ name: '失败后仍可保存' }));
    assert.equal((await snapshot()).state.courses.length, 2);
    await page.getByRole('button', { name: '关闭错误提示', exact: true }).click();
  });
  await check('Backup controls remain accessible in the minimum dark window', async () => {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
    );
    await page.evaluate(async () => {
      const s = await window.teachshelf.snapshot();
      await window.teachshelf.saveAppearance(
        { appearance: 'dark' },
        { root: s.root, revision: s.revision },
      );
    });
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.theme === 'dark' &&
        !document.querySelector('.appearance-curtain'),
    );
    await restore().scrollIntoViewIfNeeded();
    assert.equal(await restore().isEnabled(), true);
    assert.equal(await page.locator('vite-error-overlay').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: path.join(evidence, 'backup-restore-minimum-dark.png') });
  });
  await app.close();
  app = undefined;
  await launch();
  await check('Restart retains restored library, chat and later edits', async () => {
    const s = await snapshot();
    assert.ok(s.state.courses.some((c) => c.name === '备份中的课程'));
    assert.ok(s.state.courses.some((c) => c.name === '失败后仍可保存'));
    assert.equal(
      (await page.evaluate(() => window.teachshelf.chatHistory()))[0].content,
      '备份中的聊天',
    );
    assert.equal((await fs.readdir(s.root)).includes('.desktop-restore.json'), false);
  });
  await check(
    'Quit waits for an in-flight restore, then releases its lock and reopens the restored workspace',
    async () => {
      const { root: directory, revision } = await snapshot();
      const index = path.join(directory, 'library.json');
      // Hold the real index replacement until will-quit so this exercises
      // normal teardown inside the journalled operation without killing a process.
      await dialogs();
      await app.evaluate(({ app }, file) => {
        const fs = process.getBuiltinModule('node:fs/promises');
        const original = fs.rename;
        fs.rename = async (from, to) => {
          if (to === file && String(from).includes('.desktop-restore-')) {
            fs.rename = original;
            await new Promise((resolve) => {
              app.once('will-quit', () => setTimeout(resolve, 150));
              setImmediate(() => app.quit());
            });
          }
          return original(from, to);
        };
      }, index);
      const closed = app.waitForEvent('close', { timeout: 15000 });
      await page.evaluate(
        (guard) => {
          void window.teachshelf.restoreLibrary(guard).catch(() => {});
        },
        { root: directory, revision },
      );
      await closed;
      app = undefined;
      for (const file of ['.desktop-writer.lock', '.desktop-restore.json'])
        await assert.rejects(fs.stat(path.join(directory, file)), { code: 'ENOENT' });
      assert.equal(
        (await fs.readdir(directory)).some((name) => name.startsWith('.desktop-restore-')),
        false,
      );
      assert.deepEqual(
        JSON.parse(await fs.readFile(index, 'utf8')).courses.map((c) => c.name),
        ['备份中的课程'],
      );
      await launch();
      assert.deepEqual(
        (await snapshot()).state.courses.map((c) => c.name),
        ['备份中的课程'],
      );
      const edited = await page.evaluate(() =>
        window.teachshelf.createCourse({ name: '退出后仍可写' }),
      );
      assert.equal(edited.state.courses.length, 2);
    },
  );
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, rendererErrors: errors, evidence }));
} catch (e) {
  if (page)
    await page
      .screenshot({ path: path.join(evidence, 'backup-restore-failure.png') })
      .catch(() => {});
  throw e;
} finally {
  if (app) {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
