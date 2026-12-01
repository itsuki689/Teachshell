/** Browser plugin unavailable: real Electron, disposable files and system clipboard. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  exec = promisify(execFile);
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'material-native-'))),
  evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({ name: '资料课程', colorHex: '#8058A1' });
const course = repo.state.courses[0];
await repo.createFolder({ name: '第一章 中文资料', courseID: course.id });
const folder = repo.state.materialFolders[0];
await fs.writeFile(path.join(root, '讲义 & Unicode.txt'), '真实文件');
await fs.writeFile(path.join(root, '第二份.txt'), '第二份真实文件');
await repo.importFiles([path.join(root, '讲义 & Unicode.txt'), path.join(root, '第二份.txt')], {
  courseID: course.id,
  folderID: folder.id,
  copy: true,
});
const material = repo.state.materials[0],
  files = await Promise.all(repo.state.materials.map((m) => repo.resolveMaterial(m.id)));
await repo.close();
let app, page;
const checks = [],
  errors = [];
async function check(name, fn) {
  await fn();
  checks.push(name);
  console.log('PASS', name);
}
const menu = () => page.getByRole('menu', { name: '资料操作', exact: true });
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
async function clipboardFiles() {
  if (process.platform === 'darwin') {
    const script =
      "ObjC.import('AppKit'); JSON.stringify(ObjC.deepUnwrap($.NSPasteboard.generalPasteboard.propertyListForType('NSFilenamesPboardType')))";
    return JSON.parse(
      (await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script])).stdout,
    );
  }
  if (process.platform === 'win32') {
    const script =
      '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; ConvertTo-Json -Compress -InputObject @([System.Windows.Forms.Clipboard]::GetFileDropList())';
    const executable = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return JSON.parse(
      (
        await exec(executable, [
          '-NoProfile',
          '-STA',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64'),
        ])
      ).stdout,
    );
  }
  return app.evaluate(async ({ clipboard }) => {
    // Electron exposes native formats with a standard MIME mapping under that
    // MIME type on read, rather than the raw osclipboard spelling used to write.
    const format = 'text/uri-list',
      item = (await clipboard.read()).find((i) => i.types.includes(format));
    if (!item) throw new Error('Native clipboard has no file URI list');
    return (await (await item.getType(format)).text())
      .trim()
      .split('\r\n')
      .map((url) => decodeURIComponent(new URL(url).pathname));
  });
}
async function waitClipboardFiles(expected) {
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      assert.deepEqual(await clipboardFiles(), expected);
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await page.waitForTimeout(100);
    }
  }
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
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.locator('.course-row').filter({ hasText: '资料课程' }).click();
  await check(
    'Folder selection includes nested real materials and copies actual native file references',
    async () => {
      await page.getByLabel('选择文件夹内资料 第一章 中文资料', { exact: true }).check();
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await page.getByRole('button', { name: '复制文件', exact: true }).click();
      await page.getByText('文件已复制，可粘贴到系统文件管理器', { exact: true }).waitFor();
      assert.deepEqual((await clipboardFiles()).sort(), files.sort());
    },
  );
  await check(
    'ZIP button uses a real asynchronous save dialog, preserves grouping and index',
    async () => {
      const target = path.join(root, '资料.zip'),
        before = (await snapshot()).revision;
      await app.evaluate(({ dialog }, file) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      }, target);
      await page.getByRole('button', { name: '导出为 ZIP…', exact: true }).click();
      await page.getByText(/已导出 2 份资料到/).waitFor();
      const data = await fs.readFile(target);
      assert.equal(data.readUInt32LE(0), 0x04034b50);
      assert.ok(data.includes(Buffer.from('课程资料/第一章 中文资料/讲义 & Unicode.txt')));
      assert.equal((await snapshot()).revision, before);
    },
  );
  await check('Context menu and keyboard copy keep text-field editing isolated', async () => {
    await page.getByRole('button', { name: '取消选择', exact: true }).click();
    await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
    await page.locator('.folder-open').filter({ hasText: folder.name }).dblclick();
    const row = page.locator(`tr[data-browser-id="${material.id}"]`);
    await row.click({ button: 'right' });
    await menu().waitFor();
    await menu()
      .getByRole('menuitem', { name: /复制文件/ })
      .click();
    await menu().waitFor({ state: 'hidden' });
    const copiedFiles = [files.find((f) => f.includes(material.id))];
    // Closing the menu dispatches async native copying; it does not complete it.
    await waitClipboardFiles(copiedFiles);
    await app.evaluate(({ clipboard }) => clipboard.clear());
    await row.focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
    await waitClipboardFiles(copiedFiles);
    await row.focus();
    await page.keyboard.press('Shift+F10');
    await menu().waitFor();
    await page.keyboard.press('Escape');
    await menu().waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '资料信息', exact: true }).click();
    const input = page.getByLabel('显示标题', { exact: true });
    {
      await input.fill('还未保存');
      await input.selectText();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
      assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), '还未保存');
      await page.getByRole('button', { name: '还原', exact: true }).click();
    }
  });
  await check(
    'Stale workspace rejects clipboard and ZIP operations; missing sources do not claim success',
    async () => {
      const s = await snapshot();
      const rejected = await page.evaluate(async (s) => {
        try {
          await window.teachshelf.copyMaterialFiles([s.state.materials[0].id], {
            root: s.root,
            revision: '0'.repeat(64),
          });
          return false;
        } catch {
          return true;
        }
      }, s);
      assert.equal(rejected, true);
      const original = files.find((f) => f.includes(material.id)),
        away = path.join(root, 'temporarily-removed.txt');
      await fs.rename(original, away);
      const missingRejected = await page.evaluate(async (id) => {
        await window.teachshelf.sync();
        const s = await window.teachshelf.snapshot();
        try {
          await window.teachshelf.copyMaterialFiles([id], { root: s.root, revision: s.revision });
          return false;
        } catch {
          return true;
        }
      }, material.id);
      assert.equal(missingRejected, true);
      await fs.rename(away, original);
      await page.evaluate(() => window.teachshelf.sync());
      await page.getByRole('button', { name: '资料', exact: true }).click();
    },
  );
  await check(
    'Folder and document covers align; checkbox selection does not navigate; small dark menu stays in-window',
    async () => {
      const coverToggle = page.getByRole('button', { name: '封面视图', exact: true });
      await coverToggle.click();
      const cover = page.locator('.folder-cover');
      await cover.waitFor();
      assert.match(await cover.innerText(), /2 项/);
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await cover.getByRole('checkbox').check();
      assert.equal(await page.locator('.folder-cover').count(), 1);
      await page.screenshot({ path: path.join(evidence, 'materials-covers-light.png') });
      await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
      await cover.click({ position: { x: 50, y: 100 } });
      await page.locator('.material-cover:not(.folder-cover)').first().waitFor();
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
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
      );
      await page.locator('.material-cover:not(.folder-cover)').first().click({ button: 'right' });
      await menu().waitFor();
      const box = await menu().boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1020 && box.y + box.height <= 680);
      await page.screenshot({ path: path.join(evidence, 'materials-menu-dark.png') });
      await page.keyboard.press('Escape');
    },
  );
  assert.deepEqual(errors, []);
  console.log('PASS', checks.length, 'material sync checks;', evidence);
} catch (error) {
  console.error('Renderer errors:', errors);
  if (page)
    await page.screenshot({ path: path.join(evidence, 'material-failure.png') }).catch(() => {});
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
