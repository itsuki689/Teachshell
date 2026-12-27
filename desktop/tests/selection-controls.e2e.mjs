/** Verify Electron selection and native hit targets against a disposable library. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
import { contrastRatio } from '../shared/appearance.ts';
import { openWorkspace } from './workspace-navigation.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-selection-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR || path.join(root, 'evidence');
await fs.mkdir(evidence, { recursive: true });
const repo = await Repository.open(path.join(root, 'library'), { create: true });
await repo.createCourse({ name: '高等数学 A', colorHex: '#39786B' });
const courseID = repo.state.courses[0].id;
await repo.createFolder({ name: '课后练习', courseID });
const folderID = repo.state.materialFolders[0].id;
await repo.createFolder({ name: '空文件夹', courseID });
for (const [index, name] of ['习题一', '习题二', '高等数学补充笔记'].entries()) {
  const file = path.join(root, `${name}.txt`);
  await fs.writeFile(file, name);
  await repo.importFiles([file], {
    courseID,
    folderID: index < 2 ? folderID : undefined,
    copy: true,
  });
}
await repo.savePlan({ title: '复习积分换元法', courseID });
await repo.createCourse({ name: '多媒体课件', colorHex: '#FFFFFF' });
const formats = [
  'pdf',
  'PpTx',
  'docx',
  'xlsx',
  'txt',
  'png',
  'mp4',
  'mp3',
  'zip',
  'epub',
  'unknown',
];
const samples = formats.map((ext) => path.join(root, `示例.${ext}`));
for (const file of samples) await fs.writeFile(file, '格式标识测试');
await repo.importFiles(samples, { courseID: repo.state.courses.at(-1).id });
await repo.close();
let app, page;
const errors = [];
const button = (name) => page.getByRole('button', { name, exact: true });
const checkbox = (name) => page.getByRole('checkbox', { name, exact: true });
const all = () => checkbox('选择全部资料');
const folder = () => checkbox('选择文件夹内资料 课后练习');
async function check(name, run) {
  await run();
  console.log('PASS', name);
}
async function theme(appearance) {
  await page.evaluate(async (appearance) => {
    const snapshot = await window.teachshelf.snapshot();
    await window.teachshelf.saveAppearance(
      { appearance },
      { root: snapshot.root, revision: snapshot.revision },
    );
  }, appearance);
  await page.waitForFunction(
    (appearance) =>
      document.documentElement.dataset.theme === appearance &&
      !document.querySelector('.appearance-curtain'),
    appearance,
  );
}
async function selectionState(checked, indeterminate) {
  await page.waitForFunction(
    ({ checked, indeterminate }) => {
      const input = document.querySelector('input[aria-label="选择全部资料"]');
      return input.checked === checked && input.indeterminate === indeterminate;
    },
    { checked, indeterminate },
  );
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
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('.app-body');
  await page.locator('.course-row').filter({ hasText: '高等数学 A' }).click();
  await button('列表视图').click();
  await check(
    'Normal selection keeps the row highlight and inspector without edit controls',
    async () => {
      const row = page.locator('.materials-table tbody tr').filter({ hasText: '高等数学补充笔记' });
      const controls = page.locator('.materials-table .selection-checkbox');
      await row.hover();
      await row.focus();
      assert.equal(await controls.count(), 0);
      await row.locator('.check-cell').click();
      await page.locator('.material-inspector-drawer').waitFor();
      assert.equal(await row.getAttribute('aria-selected'), 'true');
      await button('编辑资料').hover();
      await page.waitForFunction(() => {
        const highlight = document.querySelector('.materials-table tr.selected .row-surface');
        return highlight && getComputedStyle(highlight).backgroundColor !== 'rgba(0, 0, 0, 0)';
      });
      assert.equal(await controls.count(), 0);
      const name = row.locator('.material-name');
      const nameLeft = (await name.boundingBox()).x;
      await button('编辑资料').click();
      assert.equal(await checkbox('选择 高等数学补充笔记').isChecked(), true);
      assert.equal((await name.boundingBox()).x, nameLeft);
      await checkbox('选择 高等数学补充笔记').uncheck();
      await selectionState(false, false);
    },
  );
  await check(
    'All/partial/none selection follows checkbox Space and nested-folder contents',
    async () => {
      await checkbox('选择 高等数学补充笔记').check();
      await selectionState(false, true);
      await all().focus();
      await all().press('Space');
      await selectionState(true, false);
      assert.equal(await folder().isChecked(), true);
      await all().press('Space');
      await selectionState(false, false);
      await button('展开文件夹 课后练习').click();
      await checkbox('选择 习题一').check();
      await selectionState(false, true);
      assert.equal(await folder().evaluate((input) => input.indeterminate), true);
      assert.equal(await checkbox('选择文件夹内资料 空文件夹').isEnabled(), false);
      await checkbox('选择文件夹内资料 空文件夹').hover();
      assert.equal(
        await checkbox('选择文件夹内资料 空文件夹').evaluate((input) =>
          Number(getComputedStyle(input).opacity),
        ),
        0.45,
      );
    },
  );
  await check(
    'Header and row checkboxes keep their inset, centered marks and hit targets across themes and zoom',
    async () => {
      await all().check();
      for (const appearance of ['light', 'dark']) {
        await theme(appearance);
        for (const [width, zoom] of [
          [1260, 1],
          [1020, 1],
          [1260, 1.25],
        ]) {
          const contentWidth = await app.evaluate(
            ({ BrowserWindow }, { width, zoom }) => {
              const win = BrowserWindow.getAllWindows()[0];
              win.setBounds({ width, height: 800 });
              win.webContents.setZoomFactor(zoom);
              return win.getContentBounds().width;
            },
            { width, zoom },
          );
          await page.waitForFunction(
            (expected) => Math.abs(innerWidth - expected) < 2,
            contentWidth / zoom,
          );
          const geometry = [];
          for (const control of await page.locator('.check-cell input').all()) {
            // Hosted desktops can constrain window height. A row below the fold
            // must be scrolled into view before testing its actual hit area.
            await control.scrollIntoViewIfNeeded();
            geometry.push(
              await control.evaluate((input) => {
                const rect = input.getBoundingClientRect(),
                  cell = input.closest('.check-cell').getBoundingClientRect();
                const style = getComputedStyle(input);
                const pseudo = getComputedStyle(input, '::after');
                return {
                  label: input.getAttribute('aria-label'),
                  display: style.display,
                  placeItems: style.placeItems,
                  width: rect.width,
                  height: rect.height,
                  left: rect.left - cell.left,
                  right: cell.right - rect.right,
                  top: rect.top - cell.top,
                  bottom: cell.bottom - rect.bottom,
                  inkWidth: parseFloat(pseudo.width),
                  inkHeight: parseFloat(pseudo.height),
                  hit: [1, rect.width - 1].every(
                    (x) =>
                      document.elementFromPoint(rect.left + x, rect.top + rect.height / 2) ===
                      input,
                  ),
                };
              }),
            );
          }
          for (const control of geometry) {
            assert.equal(control.width, 16, control.label);
            assert.equal(control.height, 16, control.label);
            assert.ok(
              control.right >= 4 && Math.abs(control.left - control.right - 8) < 1,
              JSON.stringify(control),
            );
            assert.equal(control.display, 'grid', control.label);
            assert.equal(control.placeItems, 'center', control.label);
            assert.ok(
              control.top >= 4 &&
                control.bottom >= 4 &&
                Math.abs(control.top - control.bottom) <= 1,
              JSON.stringify(control),
            );
            assert.ok(
              control.inkWidth <= control.width - 4 && control.inkHeight <= control.height - 4,
            );
            assert.ok(control.hit, `The neighboring header must not cover ${control.label}`);
          }
          if (width === 1020)
            await page.screenshot({ path: path.join(evidence, `selection-${appearance}.png`) });
        }
      }
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.webContents.setZoomFactor(1);
        win.setBounds({ width: 1260, height: 800 });
      });
    },
  );
  await check('High-contrast mode keeps the selected mark visible', async () => {
    await page.emulateMedia({ forcedColors: 'active' });
    const colors = await all().evaluate((input) => ({
      background: getComputedStyle(input).backgroundColor,
      ink: getComputedStyle(input, '::after').backgroundColor,
      opacity: getComputedStyle(input, '::after').opacity,
    }));
    assert.notEqual(colors.ink, colors.background);
    assert.notEqual(colors.ink, 'rgba(0, 0, 0, 0)');
    assert.equal(colors.opacity, '1');
    await page.emulateMedia({ forcedColors: 'none' });
  });
  await check(
    'Partial folder covers and material edit marks share size without losing selection',
    async () => {
      await all().uncheck();
      await checkbox('选择 习题一').check();
      await button('完成资料编辑').click();
      assert.equal(await page.locator('.materials-table .selection-checkbox').count(), 0);
      await button('封面视图').click();
      await button('编辑资料').click();
      assert.equal(await folder().evaluate((input) => input.indeterminate), true);
      const file = page.locator('.material-cover').filter({ hasText: '高等数学补充笔记' });
      const shapes = await page.locator('.material-cover .cover-select').evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect(),
            parent = node.closest('.material-cover').getBoundingClientRect();
          return {
            width: rect.width,
            height: rect.height,
            x: rect.x - parent.x,
            y: rect.y - parent.y,
          };
        }),
      );
      assert.ok(shapes.length >= 3);
      for (const shape of shapes) assert.deepEqual(shape, shapes[0]);
      assert.equal(shapes[0].width, 16);
      await button('取消选择').click();
      await file.click();
      assert.equal(await file.locator('.selection-checkbox.checked').count(), 1);
      await file.click();
      assert.equal(await file.getAttribute('aria-selected'), 'false');
      await folder().check();
      await file.click();
      assert.equal(await file.getAttribute('aria-selected'), 'true');
      await page.screenshot({ path: path.join(evidence, 'selection-covers-dark.png') });
      await button('完成资料编辑').click();
      assert.equal(await file.getAttribute('aria-selected'), 'true');
      assert.equal(
        await page
          .locator('.material-cover .selection-checkbox, .material-cover .lucide-check')
          .count(),
        0,
      );
      await button('列表视图').click();
      await button('编辑资料').click();
      await selectionState(true, false);
      await button('取消选择').click();
      await button('完成资料编辑').click();
    },
  );
  await check('Format badges keep distinct, readable labels on the same course', async () => {
    await page.locator('.course-row').filter({ hasText: '多媒体课件' }).click();
    await page.locator('.file-badge[data-extension="PPTX"]').waitFor();
    for (const appearance of ['light', 'dark']) {
      await theme(appearance);
      for (const contrast of ['more', 'no-preference']) {
        await page.emulateMedia({ contrast });
        const badges = await page
          .locator('.materials-table .file-badge')
          .evaluateAll((elements) => {
            // Resolve Chromium's color-mix() and light-dark() output to actual sRGB channels.
            const ctx = document
              .createElement('canvas')
              .getContext('2d', { willReadFrequently: true });
            const rgb = (color) => {
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
              return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255);
            };
            return elements.map((badge) => {
              const label = badge.querySelector('span');
              const style = getComputedStyle(label);
              return {
                ext: label.textContent,
                ink: rgb(style.color),
                paper: rgb(getComputedStyle(badge).backgroundColor),
                size: style.fontSize,
                clipped: label.scrollWidth > label.clientWidth,
              };
            });
          });
        assert.equal(badges.length, formats.length);
        assert.equal(new Set(badges.map((badge) => badge.ink.join())).size, formats.length);
        for (const badge of badges) {
          assert.equal(badge.size, '9px');
          if (badge.ext.length <= 4) assert.ok(!badge.clipped, badge.ext);
          const ratio = contrastRatio(badge.ink, badge.paper);
          assert.ok(ratio >= (contrast === 'more' ? 7 : 6), `${appearance} ${badge.ext}: ${ratio}`);
        }
      }
    }
  });
  await check('Plan selection controls and status buttons remain separate', async () => {
    await openWorkspace(page, '待完成计划');
    const selected = checkbox('选择计划 复习积分换元法');
    await selected.check();
    const input = await selected.boundingBox(),
      status = await button('完成计划 复习积分换元法').boundingBox();
    assert.ok(status.x - input.x - input.width >= 8);
    assert.equal(await page.locator('.plan-row[aria-selected="true"]').count(), 1);
  });
  await check(
    'Appearance and color marks are contained vectors; switch hit area matches its track',
    async () => {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
      await page.getByRole('tab', { name: '外观', exact: true }).click();
      const marks = await page.locator('.appearance-check svg').evaluateAll((icons) =>
        icons.map((icon) => {
          const rect = icon.getBoundingClientRect(),
            parent = icon.parentElement.getBoundingClientRect();
          return (
            rect.left > parent.left &&
            rect.right < parent.right &&
            rect.top > parent.top &&
            rect.bottom < parent.bottom
          );
        }),
      );
      assert.ok(marks.length > 0 && marks.every(Boolean));
      const hitAreas = await page.locator('.switch input').evaluateAll((inputs) =>
        inputs.map((input) => {
          const rect = input.getBoundingClientRect(),
            track = input.parentElement.querySelector('span').getBoundingClientRect();
          return (
            Math.abs(rect.x - track.x) < 1 &&
            Math.abs(rect.y - track.y) < 1 &&
            rect.width === track.width &&
            rect.height === track.height
          );
        }),
      );
      assert.ok(hitAreas.length > 0 && hitAreas.every(Boolean));
      await button('调整颜色…').click();
      const color = page.getByRole('dialog', { name: '强调色', exact: true });
      await color.getByRole('button', { name: '晴空蓝', exact: true }).click();
      assert.equal(
        await color.locator('.accent-presets button[aria-pressed="true"] svg').count(),
        1,
      );
      await color.getByRole('button', { name: '取消', exact: true }).click();
    },
  );
  assert.match(page.url(), /^file:/);
  assert.match(await page.title(), /Teachshell/);
  assert.equal(await page.locator('vite-error-overlay').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS selection controls; evidence:', evidence);
} catch (error) {
  await page?.screenshot({ path: path.join(evidence, 'selection-failure.png') }).catch(() => {});
  throw error;
} finally {
  await app
    ?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.destroy()))
    .catch(() => {});
  await app?.close().catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
}
