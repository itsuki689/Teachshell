/** Real Electron tree browsing with an isolated library; no user files or preferences. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'material-tree-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({
  name: '数据库系统概论 01班',
  semester: '2026–2027学年 第1学期',
  teacher: '何老师',
  colorHex: '#8777AE',
});
const course = repo.state.courses[0];
await repo.createFolder({ name: '教学网站', courseID: course.id });
const parent = repo.state.materialFolders.at(-1);
await repo.createFolder({ name: '课件', courseID: course.id, parentID: parent.id });
const child = repo.state.materialFolders.at(-1);
await repo.createFolder({ name: '练习', courseID: course.id });
const destination = repo.state.materialFolders.at(-1);
async function importFile(name, folderID, category) {
  const file = path.join(root, name + '.txt');
  await fs.writeFile(file, name);
  await repo.importFiles([file], { courseID: course.id, folderID, category, copy: true });
  return repo.state.materials.find((m) => m.originalName === name + '.txt');
}
const nested = await importFile('关系代数', child.id, '教材');
const sibling = await importFile('课程介绍', parent.id, '课件');
const loose = await importFile('复习提纲', undefined, '课件');
await repo.close();
let app, page;
const errors = [];
const row = (id) => page.locator(`tr[data-browser-id="${id}"]`);
async function check(name, run) {
  await run();
  console.log('PASS', name);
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
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.locator('.course-row').filter({ hasText: course.name }).click();
  await page.getByRole('button', { name: '列表视图', exact: true }).click();
  await check('Nested folders expand in place and preserve course totals', async () => {
    assert.match(await page.locator('.library-heading .subtle-count').innerText(), /3 份/);
    assert.equal(await row(nested.id).count(), 0);
    await page.getByRole('button', { name: '展开文件夹 教学网站', exact: true }).click();
    await row(child.id).waitFor();
    await page.getByRole('button', { name: '展开文件夹 课件', exact: true }).click();
    await row(nested.id).waitFor();
    assert.equal(await row(nested.id).locator('.folder-guide').count(), 2);
    assert.equal(await page.locator('.breadcrumb-bar').count(), 0);
    await page.screenshot({ path: path.join(evidence, 'materials-tree-light.png') });
  });
  await check(
    'Keyboard collapse, expand and range selection include nested materials',
    async () => {
      await row(child.id).focus();
      await page.keyboard.press('ArrowLeft');
      await row(nested.id).waitFor({ state: 'detached' });
      await page.keyboard.press('ArrowRight');
      await row(nested.id).waitFor();
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(
        (id) =>
          document.querySelector(`tr[data-browser-id="${id}"]`)?.getAttribute('aria-selected') ===
          'true',
        nested.id,
      );
      await page.keyboard.press('Shift+ArrowDown');
      await page.waitForFunction(
        () => document.querySelectorAll('tr[aria-selected="true"]').length === 2,
      );
      assert.equal(await row(sibling.id).getAttribute('aria-selected'), 'true');
      await page.getByRole('button', { name: '取消选择', exact: true }).click();
    },
  );
  await check(
    'Search and category filters find collapsed descendants and keep expansion state',
    async () => {
      await page.getByRole('button', { name: '收起文件夹 教学网站', exact: true }).click();
      await page.getByLabel('搜索资料', { exact: true }).fill('关系');
      await row(nested.id).waitFor();
      assert.equal(await page.locator('tr[data-folder-id]').count(), 0);
      await page.getByRole('button', { name: '清除搜索', exact: true }).click();
      await row(nested.id).waitFor({ state: 'detached' });
      await page.getByLabel('类别筛选', { exact: true }).selectOption('教材');
      await row(nested.id).waitFor();
      assert.equal(await row(loose.id).count(), 0);
      await page.getByLabel('类别筛选', { exact: true }).selectOption('');
      await page.getByRole('button', { name: '展开文件夹 教学网站', exact: true }).click();
      await row(nested.id).waitFor();
    },
  );
  await check(
    'Dragging a nested material to another folder updates the real repository',
    async () => {
      await row(nested.id).click();
      const transfer = await page.evaluateHandle((id) => {
        const data = new DataTransfer();
        data.setData('application/x-teachshelf-ids', JSON.stringify([id]));
        return data;
      }, nested.id);
      await row(destination.id).dispatchEvent('drop', { dataTransfer: transfer });
      await page.waitForFunction(
        async ({ id, folderID }) =>
          (await window.teachshelf.snapshot()).state.materials.find((m) => m.id === id)
            ?.folderID === folderID,
        { id: nested.id, folderID: destination.id },
      );
      await transfer.dispose();
      await row(nested.id).waitFor({ state: 'detached' });
      await page.getByRole('button', { name: '展开文件夹 练习', exact: true }).click();
      await row(nested.id).waitFor();
    },
  );
  await check(
    'Folder navigation and breadcrumbs remain available beside tree disclosure',
    async () => {
      await row(parent.id).locator('.folder-open').click();
      await page.locator('.breadcrumb-bar').waitFor();
      assert.equal(await row(loose.id).count(), 0);
      await page.getByRole('button', { name: '资料', exact: true }).click();
      await row(loose.id).waitFor();
      await row(child.id).focus();
      await page.keyboard.press('Enter');
      await page.locator('.breadcrumb-bar').waitFor();
      assert.equal(
        await page.locator('.breadcrumb-bar button').filter({ hasText: '课件' }).count(),
        1,
      );
      await page.getByRole('button', { name: '资料', exact: true }).click();
    },
  );
  await check(
    'Compact dark tree has usable names and no horizontal viewport overflow',
    async () => {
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
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      const name = await row(nested.id).locator('.material-name strong').boundingBox();
      assert.ok(name.width > 80);
      await page.screenshot({ path: path.join(evidence, 'materials-tree-dark-compact.png') });
    },
  );
  assert.deepEqual(errors, []);
  console.log('PASS material tree; evidence:', evidence);
} catch (error) {
  if (page)
    await page
      .screenshot({ path: path.join(evidence, 'material-tree-failure.png') })
      .catch(() => {});
  console.error('Renderer errors:', errors);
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
