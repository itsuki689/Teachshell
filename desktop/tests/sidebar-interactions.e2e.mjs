import { waitForState } from './wait-for-state.mjs';
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'sidebar-interactions-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
for (const [name, semester] of [
  ['A课程', '秋季'],
  ['B课程', '春季'],
  ['C课程', '秋季'],
])
  await repo.createCourse({ name, semester });
const [a, b, c] = repo.state.courses;
await repo.close();
let app, page;
const errors = [];
const row = (id) => page.locator(`[data-course-id="${id}"]`);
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
  await check(
    'Eight labelled shortcuts fit the narrow sidebar and expose their destinations',
    async () => {
      const handle = page.getByRole('separator', { name: '调整侧栏宽度' });
      await handle.press('Home');
      const brand = page.locator('.sidebar .brand');
      const wordmark = brand.locator('strong');
      assert.equal(await wordmark.innerText(), 'Teachshell');
      assert.equal(await wordmark.evaluate((el) => getComputedStyle(el).fontSize), '24px');
      assert.ok(await brand.evaluate((el) => el.scrollWidth <= el.clientWidth));
      const workspace = page.getByRole('navigation', { name: '工作区', exact: true });
      const shortcuts = page.getByRole('navigation', { name: '快捷入口', exact: true });
      const upper = await workspace.boundingBox();
      assert.ok(upper.y + upper.height <= (await shortcuts.boundingBox()).y);
      await workspace.getByRole('button').last().press('Tab');
      assert.ok(
        await shortcuts
          .getByRole('button')
          .first()
          .evaluate((el) => el === document.activeElement),
      );
      const entries = await shortcuts.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect();
          return {
            label: button.getAttribute('aria-label'),
            title: button.title,
            text: button.textContent.trim(),
            top: box.top,
            width: box.width,
            fits: button.scrollWidth <= button.clientWidth && button.querySelector('svg') !== null,
          };
        }),
      );
      assert.deepEqual(
        entries.map((entry) => entry.label),
        [
          '今日概览',
          '作业中心',
          '全部资料',
          '我的收藏',
          '最近打开',
          '未分类',
          '作业文件夹',
          '待完成计划',
        ],
      );
      assert.ok(entries[4].top > entries[0].top);
      for (const [index, entry] of entries.entries()) {
        assert.equal(entry.title, entry.label);
        assert.equal(entry.text, ['作业文件', '待完成'][index - 6] ?? entry.label);
        assert.equal(entry.top, entries[index < 4 ? 0 : 4].top);
        assert.ok(entry.fits && entry.width >= 46, entry.label);
      }
      for (const name of ['今日概览', '作业中心', '全部资料']) {
        const entry = shortcuts.getByRole('button', { name, exact: true });
        await entry.click();
        await page.getByRole('heading', { name, exact: true }).first().waitFor();
        assert.equal(await entry.getAttribute('aria-current'), 'page');
      }
    },
  );
  await check('Course keyboard navigation and context actions stay reachable', async () => {
    await row(a.id).focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(
      (id) => document.activeElement?.getAttribute('data-course-id') === id,
      b.id,
    );
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: '编辑课程', exact: true }).waitFor();
    await page.getByRole('menuitem', { name: '编辑课程', exact: true }).click();
    await page.getByRole('dialog', { name: '编辑课程', exact: true }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await row(a.id).locator('.course-marker').click();
    await page.getByRole('dialog', { name: '编辑课程', exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole('dialog', { name: '编辑课程', exact: true })
        .locator('input[type=color]')
        .count(),
      1,
    );
    await page.getByRole('button', { name: '取消', exact: true }).click();
  });
  await check('Dragging within filtered courses preserves hidden positions', async () => {
    await page
      .locator('#workspace-sidebar')
      .getByLabel('学期标签', { exact: true })
      .selectOption('秋季');
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await row(c.id).dispatchEvent('dragstart', { dataTransfer: transfer });
    const box = await row(a.id).boundingBox();
    await row(a.id).dispatchEvent('dragover', { dataTransfer: transfer, clientY: box.y + 2 });
    await row(a.id).dispatchEvent('drop', { dataTransfer: transfer });
    await waitForState(
      page,
      async (ids) =>
        JSON.stringify((await window.teachshelf.snapshot()).state.sidebarCourseOrder) ===
        JSON.stringify(ids),
      [c.id, b.id, a.id],
    );
    await transfer.dispose();
  });
  await check('Disabling selection animation retains a static mosaic', async () => {
    await row(a.id).click();
    await page.evaluate(async () => {
      const snapshot = await window.teachshelf.snapshot();
      await window.teachshelf.saveAppearance(
        { showCourseSelectionEffect: false },
        { root: snapshot.root, revision: snapshot.revision },
      );
    });
    await page.waitForFunction((id) => {
      const canvas = document.querySelector(`[data-course-id="${id}"] canvas`);
      return (
        canvas &&
        canvas
          .getContext('2d')
          .getImageData(0, 0, canvas.width, canvas.height)
          .data.some((value, index) => index % 4 === 3 && value > 0)
      );
    }, a.id);
  });
  await check('Sidebar supports bounded keyboard resizing and animated collapse', async () => {
    const handle = page.getByRole('separator', { name: '调整侧栏宽度' });
    await handle.focus();
    await page.keyboard.press('End');
    assert.equal(await handle.getAttribute('aria-valuenow'), '300');
    await page.getByRole('button', { name: '隐藏侧栏', exact: true }).click();
    await page.locator('.sidebar-shell').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '显示侧栏', exact: true }).click();
    await page.locator('.sidebar-shell').waitFor({ state: 'visible' });
    await handle.focus();
    await page.keyboard.press('Home');
    assert.equal(await handle.getAttribute('aria-valuenow'), '210');
    assert.ok(await page.getByRole('button', { name: '打开资料库文件夹' }).isVisible());
    await page.getByRole('button', { name: '提醒', exact: true }).click();
    await page.getByRole('heading', { name: '提醒', exact: true }).waitFor();
  });
  await page.screenshot({ path: path.join(evidence, 'sidebar-reminders-light.png') });
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
