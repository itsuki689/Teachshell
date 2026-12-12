/** Real desktop dialogs are stubbed only for the disposable source and target folders. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-backups-ui-')));
const profile = path.join(root, 'app-data');
const live = path.join(root, 'library');
const semester = path.join(root, 'semester');
const copies = path.join(root, 'copies');
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
let app, page;
const errors = [];
const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const choose = (target) =>
  app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: !folder, filePaths: folder ? [folder] : [] });
  }, target);
async function settings() {
  await button('打开设置', page.locator('.titlebar')).click();
  await page.getByRole('tab', { name: '备份', exact: true }).click();
  await button('备份所选…').waitFor();
}
async function seed(dir, name) {
  const repo = await Repository.open(dir, { create: true });
  try {
    await repo.createCourse({ name });
  } finally {
    await repo.close();
  }
}
try {
  await fs.mkdir(evidence, { recursive: true });
  await fs.mkdir(profile);
  await fs.mkdir(copies);
  await seed(live, '科研资料');
  await seed(semester, '离散数学');
  const libraries = [
    { id: randomUUID(), name: '我的资料库', root: live, kind: 'general' },
    { id: randomUUID(), name: '2026 秋季', root: semester, kind: 'semester' },
    { id: randomUUID(), name: '离线库', root: path.join(root, 'offline'), kind: 'general' },
  ];
  await fs.writeFile(
    path.join(profile, 'desktop-settings.json'),
    JSON.stringify({ libraryPath: live, libraries }),
  );
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('.app-body').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1100, height: 780 }),
  );
  const original = await snapshot();
  const guard = original.workspaceID;
  await settings();
  const list = page.getByRole('group', { name: '选择要备份的资料库' });
  assert.equal(await list.getByLabel('我的资料库').isChecked(), true);
  assert.equal(await list.getByLabel('2026 秋季').isChecked(), false);
  await choose(null);
  await button('备份所选…').click();
  await page.locator('.statusbar').filter({ hasText: '已取消备份' }).waitFor();
  await choose(copies);
  await button('全选').click();
  await button('备份所选…').click();
  await list.getByText(/资料库暂不可用/).waitFor();
  await page
    .locator('.backup-list')
    .getByRole('status')
    .filter({ hasText: '已备份 2 个资料库，1 个失败' })
    .waitFor();
  await page.screenshot({ path: path.join(evidence, 'library-backups.png'), scale: 'css' });
  assert.equal((await snapshot()).workspaceID, guard);
  const dates = await page.evaluate(() => window.teachshelf.backupHistory());
  assert.deepEqual(
    Object.keys(dates).sort(),
    libraries
      .slice(0, 2)
      .map((i) => i.id)
      .sort(),
  );
  const files = await fs.readdir(copies);
  assert.equal(files.length, 2);
  const backup = path.join(
    copies,
    files.find((f) => f.includes('2026 秋季')),
  );
  const originalBytes = await fs.readFile(path.join(backup, 'Library', 'library.json'));
  console.log(
    'PASS Multi-library backup keeps the same workspace, dates only successful backups and isolates the offline source',
  );
  await choose(backup);
  await button('还原为新库…').click();
  const modal = page.getByRole('dialog', { name: '还原为新资料库' });
  const name = modal.getByLabel('新资料库名称');
  await modal.getByText(/1 门课程 · 0 份资料 · 0 项计划/).waitFor();
  assert.equal(await name.inputValue(), '2026 秋季 副本');
  assert.equal(await modal.getByLabel('资料库类型').inputValue(), 'semester');
  await name.fill('我的资料库');
  assert.equal(await button('还原并打开', modal).isEnabled(), false);
  await name.fill('独立还原');
  await modal.getByLabel('资料库类型').selectOption('general');
  await page.screenshot({ path: path.join(evidence, 'library-restore-new.png'), scale: 'css' });
  await button('还原并打开', modal).click();
  await page
    .locator('.sidebar')
    .getByRole('button', { name: '切换资料库' })
    .filter({ hasText: '独立还原' })
    .waitFor();
  const restored = await snapshot();
  assert.notEqual(restored.workspaceID, guard);
  assert.notEqual(restored.root, live);
  assert.notEqual(restored.root, semester);
  assert.equal(restored.state.courses[0].name, '离散数学');
  const next = await page.evaluate(() => window.teachshelf.listLibraries());
  assert.equal(next.length, 4);
  assert.equal(next[0].kind, 'general');
  assert.equal(next[0].name, '独立还原');
  assert.deepEqual(await fs.readFile(path.join(backup, 'Library', 'library.json')), originalBytes);
  assert.deepEqual(await fs.readFile(path.join(semester, 'library.json')), originalBytes);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(live, 'library.json'), 'utf8')).courses[0].name,
    '科研资料',
  );
  await assert.rejects(
    page.evaluate((w) => window.teachshelf.previewBackup(w), guard),
    /已切换/,
  );
  await assert.rejects(
    page.evaluate(({ w, t }) => window.teachshelf.restoreLibraryCopy(t, '失效', 'general', w), {
      w: restored.workspaceID,
      t: randomUUID(),
    }),
    /预览已失效/,
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS Preview, duplicate guards and restore-as-new keep both original libraries and backup bytes intact',
  );
} catch (error) {
  if (page && !page.isClosed())
    await page.screenshot({ path: path.join(evidence, 'library-backups-failure.png') });
  throw error;
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
