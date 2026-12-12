/** Browser plugin not available. Use the real Electron bridge and a disposable catalog. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-search-ui-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || root;
const current = {
  id: randomUUID(),
  name: '阅读资料',
  kind: 'general',
  root: path.join(root, 'library'),
};
const other = {
  id: randomUUID(),
  name: '2026 秋季',
  kind: 'semester',
  root: path.join(root, 'fall'),
  archived: true,
};
const offline = {
  id: randomUUID(),
  name: '移动硬盘',
  kind: 'general',
  root: path.join(root, 'offline'),
};
let app, page;
const errors = [];
const field = () => page.getByRole('combobox', { name: '搜索课程、资料和计划', exact: true });
const scope = () => page.getByRole('combobox', { name: '搜索范围', exact: true });
const filter = () => page.getByRole('combobox', { name: '结果类型', exact: true });
const options = () => page.getByRole('listbox', { name: '全局搜索结果' }).getByRole('option');
const option = (name) => page.getByRole('option', { name, exact: true });
const button = (name) => page.getByRole('button', { name, exact: true });
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const settle = async () =>
  page.waitForFunction(
    () => document.querySelector('.workspace-search input')?.getAttribute('aria-busy') === 'false',
  );
const capture = async (name) =>
  page.screenshot({ path: path.join(evidence, name + '.png'), scale: 'css' });
try {
  await fs.mkdir(evidence, { recursive: true });
  const profile = path.join(root, 'app-data');
  await fs.mkdir(profile);
  const source = await Repository.open(current.root, { create: true });
  try {
    await source.createCourse({ name: '计算机网络', teacher: '陈老师' });
    const note = path.join(root, '网络实验记录.txt');
    await fs.writeFile(note, '不索引文件正文');
    await source.importFiles([note], { courseID: source.state.courses[0].id, copy: true });
  } finally {
    await source.close();
  }
  // A restored copy can contain every original record ID.
  await fs.cp(current.root, other.root, { recursive: true });
  const term = await Repository.open(other.root);
  try {
    await term.savePlan({
      title: '网络实验报告',
      kind: '作业',
      deadline: '2026-12-20T20:00:00+08:00',
      hasExecutionTime: false,
      deadlineIsAllDay: false,
      showOnCalendar: false,
    });
    await term.savePlan({
      title: '网络答疑',
      kind: '计划',
      location: '教学楼',
      startsAt: '2026-12-15T14:00:00+08:00',
      hasExecutionTime: true,
      showOnCalendar: true,
    });
  } finally {
    await term.close();
  }
  const index = path.join(other.root, 'library.json');
  const data = JSON.parse(await fs.readFile(index, 'utf8'));
  for (let i = 1; i <= 33; i++)
    data.courses.push({
      ...data.courses[0],
      id: randomUUID().toUpperCase(),
      name: '课程示例 ' + i,
      storageDirectory: undefined,
      materialRootName: undefined,
    });
  const original = JSON.stringify(data);
  await fs.writeFile(index, original);
  await fs.writeFile(
    path.join(profile, 'desktop-settings.json'),
    JSON.stringify({ libraryPath: current.root, libraries: [current, other, offline] }),
  );
  const binary = process.env.TEACHSHELF_EXECUTABLE;
  app = await _electron.launch({
    executablePath: binary || electron,
    args: binary ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) errors.push(msg.text());
  });
  await page.locator('.app-body').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  assert.match(page.url(), /^file:.*index\.html$/);
  assert.equal(await page.title(), 'Teachshell · 课屿');
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  await field().fill('网络');
  assert.equal(await scope().inputValue(), 'current');
  assert.equal(await options().count(), 2);
  await scope().selectOption('all');
  await option('打开作业 网络实验报告 · 2026 秋季').waitFor();
  await settle();
  assert.equal(await options().count(), 6);
  assert.match(await option('打开作业 网络实验报告 · 2026 秋季').innerText(), /未开始.*20:00/);
  await page.locator('.search-warning').filter({ hasText: '移动硬盘' }).waitFor();
  assert.equal((await snapshot()).root, current.root);
  assert.equal(await fs.readFile(index, 'utf8'), original);
  await assert.rejects(fs.stat(path.join(other.root, '.desktop-writer.lock')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(offline.root), { code: 'ENOENT' });
  await capture('library-search-all');
  console.log(
    'PASS default scope, shared IDs, explicit cross-library search, offline isolation, source untouched',
  );

  await scope().selectOption(other.id);
  await field().fill('网络答疑');
  await field().fill('课程示例');
  await button('查看全部课程').click();
  await option('打开课程 课程示例 7 · 2026 秋季').waitFor();
  assert.equal(await options().count(), 30);
  await button('下一页').click();
  await option('打开课程 课程示例 33 · 2026 秋季').waitFor();
  assert.equal(await options().count(), 3);
  await button('上一页').click();
  await option('打开课程 课程示例 1 · 2026 秋季').waitFor();
  assert.equal(await page.locator('.search-warning').count(), 0);
  await filter().selectOption('all');
  await field().fill('网络');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1020, height: 680 }),
  );
  await option('打开计划 网络答疑 · 2026 秋季').waitFor();
  assert.equal(await options().count(), 4);
  const panel = page.locator('.workspace-search-results');
  assert.ok(
    await panel.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
    ),
  );
  await capture('library-search-semester');
  console.log('PASS archived semester, rapid typing, type filters, paging and narrow layout');
  await field().press('Escape');

  await page.locator('[data-toolbar-action="settings"]').click();
  await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
  const draft = page.getByLabel('模型名称', { exact: true });
  await draft.fill('保留这份草稿');
  await field().fill('网络实验记录');
  await scope().selectOption('all');
  const item = option('打开资料 网络实验记录 · 2026 秋季');
  await item.click();
  const dialog = page.getByRole('dialog', { name: '丢弃未保存的设置？', exact: true });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await draft.inputValue(), '保留这份草稿');
  assert.equal(await field().inputValue(), '网络实验记录');
  assert.equal((await snapshot()).root, current.root);
  await item.click();
  await dialog.getByRole('button', { name: '丢弃修改', exact: true }).click();
  await page.locator('.inspector').getByLabel('实际文件名').waitFor();
  assert.equal((await snapshot()).root, other.root);
  assert.equal(await field().inputValue(), '');
  await field().fill('计算机网络');
  assert.equal(await scope().inputValue(), 'current');
  await scope().selectOption(current.id);
  await option('打开课程 计算机网络 · 阅读资料').click();
  await settle();
  await page.getByRole('heading', { name: '计算机网络', exact: true }).waitFor();
  assert.equal((await snapshot()).root, current.root);
  await field().fill('网络实验报告');
  await scope().selectOption(other.id);
  await option('打开作业 网络实验报告 · 2026 秋季').waitFor();
  await field().press('Enter');
  await page.getByRole('dialog', { name: '编辑计划' }).waitFor();
  assert.equal(await page.getByLabel('计划名称', { exact: true }).inputValue(), '网络实验报告');
  assert.equal((await snapshot()).root, other.root);
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  console.log(
    'PASS draft cancellation preserves query and scope, material/course/assignment navigation resolves the correct library',
  );
  assert.deepEqual(errors, []);
} catch (error) {
  await capture('library-search-failure').catch(() => {});
  console.error(errors);
  throw error;
} finally {
  await app
    ?.evaluate(({ app, dialog }) => {
      dialog.showMessageBoxSync = () => 1;
      app.quit();
    })
    .catch(() => {});
  await app?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
}
