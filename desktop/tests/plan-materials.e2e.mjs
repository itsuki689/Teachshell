import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { jumpScheduleDate, selectedScheduleDate, selectScheduleMode } from './schedule-ui.mjs';
import { openWorkspace } from './workspace-navigation.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-links-')));
const day = '2026-10-12';
async function fixture() {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  try {
    await repo.createCourse({ name: '数学分析', colorHex: '#39786B' });
    const courseID = repo.state.courses[0].id;
    await repo.createFolder({ name: '习题', courseID });
    const folderID = repo.state.materialFolders[0].id;
    const sources = ['讲义.txt', '补充题.txt', '缺件.txt'].map((name) => path.join(root, name));
    for (const source of sources) await fs.writeFile(source, 'Offline preview');
    assert.equal((await repo.importFiles(sources, { courseID, folderID })).imported, 3);
    const [base, extra, missing] = sources.map((source) =>
      repo.state.materials.find((m) => m.originalName === path.basename(source)),
    );
    await repo.savePlan({
      title: '每周复习',
      courseID,
      startsAt: '2026-10-05T10:00:00+08:00',
      endsAt: '2026-10-05T11:00:00+08:00',
      origin: 'activity',
      hasExecutionTime: true,
      isAllDay: false,
      materialIDs: [base.id, missing.id],
      repeatRule: { frequency: 'weekly', interval: 1 },
    });
    await repo.savePlan(
      { id: repo.state.tasks[0].id, title: '单次复习', materialIDs: [extra.id] },
      'thisOccurrence',
      day + 'T10:00:00+08:00',
    );
    await fs.unlink(path.join(repo.root, missing.storedPath));
    await repo.sync();
    assert.equal(repo.state.materials.find((m) => m.id === missing.id).isMissing, true);
    return { courseID, base, extra };
  } finally {
    await repo.close();
  }
}

let app;
try {
  const { courseID, base, extra } = await fixture();
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  await app.evaluate(({ shell }) => {
    globalThis.openedFiles = [];
    shell.openPath = async (file) => {
      globalThis.openedFiles.push(file);
      return '';
    };
  });
  const page = await app.firstWindow();
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('.app-body').waitFor();
  const tasks = async () => (await page.evaluate(() => window.teachshelf.snapshot())).state.tasks;
  const before = await tasks();
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const detail = page.locator('.plan-detail');
  const list = page.locator('.plan-list-workspace');
  const query = list.getByLabel('搜索计划', { exact: true });
  const course = list.getByLabel('计划课程筛选', { exact: true });
  const status = list.getByLabel('计划状态筛选', { exact: true });
  async function locate(file, scope) {
    await button('定位 ' + file.originalName, scope).click();
    await page.locator('[data-browser-id="' + file.id + '"][aria-selected="true"]').waitFor();
    await button('后退').click();
  }
  await openWorkspace(page, '待完成计划');
  await query.fill('复习');
  await course.selectOption(courseID);
  await status.selectOption('all');
  await button('查看关联资料 每周复习').click();
  await detail.getByText('讲义.txt', { exact: true }).waitFor();
  await detail.getByText('文件缺失', { exact: true }).waitFor();
  assert.ok(await button('打开 缺件.txt', detail).isDisabled());
  assert.ok(await button('预览 缺件.txt', detail).isDisabled());
  await button('预览 讲义.txt', detail).click();
  const preview = page.getByRole('dialog', { name: '讲义.txt', exact: true });
  await preview.frameLocator('iframe').getByText('Offline preview').waitFor();
  await button('关闭', preview).click();
  await button('打开 讲义.txt', detail).click();
  await page.waitForFunction(
    async (id) =>
      (await window.teachshelf.snapshot()).state.materials.some(
        (m) => m.id === id && m.lastOpenedAt != null,
      ),
    base.id,
  );
  assert.deepEqual(await app.evaluate(() => globalThis.openedFiles), [
    path.join(root, 'library', base.storedPath),
  ]);
  await locate(base, detail);
  await detail.getByText('讲义.txt', { exact: true }).waitFor();
  assert.equal(await query.inputValue(), '复习');
  assert.equal(await course.inputValue(), courseID);
  assert.equal(await status.inputValue(), 'all');
  console.log('PASS pending plan links, missing files, preview, open and filtered return');

  await button('计划', page.locator('.sidebar')).click();
  await selectScheduleMode(page, '查看课表');
  await jumpScheduleDate(page, day);
  const search = page.locator('.schedule-filters').getByLabel('搜索计划');
  await search.fill('单次复习');
  await page.locator('.timeline-event').filter({ hasText: '单次复习' }).click();
  const inspector = page.locator('.timeline-selection');
  await inspector.getByText('补充题.txt', { exact: true }).waitFor();
  assert.equal(await inspector.getByText('讲义.txt', { exact: true }).count(), 0);
  await locate(extra, inspector);
  await inspector.getByText('补充题.txt', { exact: true }).waitFor();
  assert.equal(await selectedScheduleDate(page), day);
  assert.equal(await search.inputValue(), '单次复习');
  await button('计划列表视图').click();
  // The fading copy of a closed list is inert and no longer has a dialog role.
  const listSearch = page
    .getByRole('dialog', { name: '计划列表', exact: true })
    .getByLabel('搜索计划', { exact: true });
  await listSearch.fill('复习');
  await button('查看临时变更 每周复习').click();
  const changes = page.getByRole('dialog', { name: '计划临时变更', exact: true });
  await locate(extra, changes);
  await changes.getByText('补充题.txt', { exact: true }).waitFor();
  assert.equal(await selectedScheduleDate(page), day);
  assert.equal(await listSearch.inputValue(), '复习');
  assert.deepEqual(await tasks(), before);
  assert.deepEqual(errors, []);
  console.log('PASS single-occurrence links, selected date, week filters and embedded history');
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
