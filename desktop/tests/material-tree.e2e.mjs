/** Real Electron tree browsing with an isolated library; no user files or preferences. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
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
async function importFile(name, folderID, category, copy = true) {
  const file = path.join(root, name + '.txt');
  await fs.writeFile(file, name);
  await repo.importFiles([file], { courseID: course.id, folderID, category, copy });
  return repo.state.materials.find((m) => m.originalName === name + '.txt');
}
const nested = await importFile('关系代数', child.id, '教材');
const sibling = await importFile('课程介绍', parent.id, '课件');
const loose = await importFile('复习提纲', undefined, '课件', false);
await repo.close();
let app, page;
const errors = [];
const row = (id) => page.locator(`tr[data-browser-id="${id}"]`);
async function waitSnapshot(predicate) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const snapshot = await page.evaluate(() => window.teachshelf.snapshot());
    if (predicate(snapshot)) {
      // A committed repository read can overtake the UI command's IPC reply.
      // Wait for that reply to be applied before starting the next UI mutation.
      await page.locator('.statusbar .spinning').waitFor({ state: 'hidden' });
      return snapshot;
    }
    await delay(50);
  }
  throw new Error('Timed out waiting for committed library snapshot');
}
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
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.waitForSelector('.app-body');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
  );
  await page.locator('.course-row').filter({ hasText: course.name }).click();
  await page.getByRole('button', { name: '列表视图', exact: true }).click();
  await check(
    'Library controls form one compact group at standard and minimum widths',
    async () => {
      for (const width of [1260, 1020]) {
        const contentWidth = await app.evaluate(({ BrowserWindow }, width) => {
          const win = BrowserWindow.getAllWindows()[0];
          win.setBounds({ width, height: 800 });
          return win.getContentBounds().width;
        }, width);
        await page.waitForFunction((width) => innerWidth === width, contentWidth);
        const info = await page
          .getByRole('button', { name: '资料信息', exact: true })
          .boundingBox();
        const edit = await page
          .getByRole('button', { name: '编辑资料', exact: true })
          .boundingBox();
        assert.ok(edit.x - info.x - info.width <= 13, 'No hidden batch-toolbar width before Edit');
        assert.ok(edit.x >= info.x + info.width, 'Edit does not overlap the info button');
        assert.ok(edit.x + edit.width <= width, 'Edit stays inside the window');
        await page.getByRole('button', { name: '编辑资料', exact: true }).click();
        assert.deepEqual(
          await page.getByRole('button', { name: '完成资料编辑', exact: true }).boundingBox(),
          edit,
        );
        await page.getByRole('button', { name: '全选', exact: true }).click();
        const bar = page.locator('.selection-bar');
        await bar.getByText('已选择 3 份', { exact: true }).waitFor();
        assert.ok(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth));
        for (const action of await bar.getByRole('button').all()) {
          const box = await action.boundingBox();
          assert.ok(box.x >= 0 && box.x + box.width <= edit.x, await action.innerText());
          assert.ok(
            await action.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(rect.right - 3, rect.y + rect.height / 2),
              );
            }),
            await action.innerText(),
          );
        }
        await bar.getByRole('button', { name: '取消选择', exact: true }).click();
        await bar.getByText('已选择 0 份', { exact: true }).waitFor();
        await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
      }
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setBounds({ width: 1260, height: 800 }),
      );
    },
  );
  await check(
    'Information drawer shares space with the canvas and yields it back to edit mode',
    async () => {
      const before = await page.locator('.material-canvas').boundingBox();
      await page.getByRole('button', { name: '资料信息', exact: true }).click();
      await page
        .getByText('选择一份资料，查看和编辑名称、类别、标签与备注。', { exact: true })
        .waitFor();
      const withPanel = await page.locator('.material-canvas').boundingBox();
      assert.ok(withPanel.width < before.width);
      assert.ok(
        withPanel.x + withPanel.width <= (await page.locator('.inspector').boundingBox()).x,
      );
      await page.getByRole('button', { name: '关闭资料信息', exact: true }).click();
      await row(loose.id).press('ControlOrMeta+a');
      await page.getByRole('button', { name: '资料信息', exact: true }).click();
      await page.getByText('已选择多份资料，请选择一份查看详细信息。', { exact: true }).waitFor();
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await page.locator('.material-inspector-drawer').waitFor({ state: 'detached' });
      assert.deepEqual(await page.locator('.material-canvas').boundingBox(), before);
      await page.getByRole('button', { name: '取消选择', exact: true }).click();
      await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
      await page.getByRole('button', { name: '关闭资料信息', exact: true }).click();
    },
  );
  await check('Nested folders expand in place and preserve course totals', async () => {
    assert.match(await page.locator('.library-heading .subtle-count').innerText(), /3 份/);
    assert.equal(await row(nested.id).count(), 0);
    await page.getByRole('button', { name: '展开文件夹 教学网站', exact: true }).click();
    await row(child.id).waitFor();
    await page.getByRole('button', { name: '展开文件夹 课件', exact: true }).click();
    await row(nested.id).waitFor();
    assert.equal(await page.locator('.folder-guide-overlay .folder-guide').count(), 2);
    assert.equal(await page.locator('.breadcrumb-bar').count(), 0);
    await page.waitForFunction(
      () =>
        !document.querySelector(
          '.material-row-enter-active, .material-row-move, .folder-guide-enter-active',
        ),
    );
    await page.screenshot({ path: path.join(evidence, 'materials-tree-light.png') });
  });
  await check(
    'Folder hover covers left controls and collapse moves rows continuously',
    async () => {
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await row(child.id).locator('.folder-open').hover();
      await delay(180);
      const highlight = await row(child.id).evaluate((row) => {
        const surface = row.querySelector('.row-surface');
        const button = row.querySelector('.folder-open');
        const check = row.querySelector('input');
        return {
          background: getComputedStyle(surface).backgroundColor,
          expected: getComputedStyle(row).getPropertyValue('--surface-hover').trim(),
          button: getComputedStyle(button).backgroundColor,
          left: surface.getBoundingClientRect().left,
          checkbox: check.getBoundingClientRect().left,
        };
      });
      assert.notEqual(highlight.background, 'rgba(0, 0, 0, 0)');
      assert.equal(highlight.button, 'rgba(0, 0, 0, 0)', 'No partial button-only highlight');
      assert.ok(highlight.left <= highlight.checkbox, 'Highlight includes checkbox and disclosure');
      await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
      const frames = await page.evaluate(
        async ({ childID, nestedID, siblingID }) => {
          const row = (id) => document.querySelector(`tr[data-browser-id="${id}"]`);
          const original = row(nestedID).getBoundingClientRect();
          const columns = [...row(nestedID).cells].map(
            (cell) => cell.getBoundingClientRect().width,
          );
          const frames = [];
          const start = performance.now();
          frames.push({ y: row(siblingID).getBoundingClientRect().y });
          row(childID).querySelector('.folder-disclosure').click();
          while (performance.now() - start < 400) {
            await new Promise(requestAnimationFrame);
            const leaving = row(nestedID);
            frames.push({
              y: row(siblingID).getBoundingClientRect().y,
              leaving: leaving?.classList.contains('material-row-leave-active'),
              opacity: leaving && Number(getComputedStyle(leaving).opacity),
              rowOffset: leaving && leaving.getBoundingClientRect().y - original.y,
              columnError:
                leaving &&
                Math.max(
                  ...[...leaving.cells].map((cell, index) =>
                    Math.abs(cell.getBoundingClientRect().width - columns[index]),
                  ),
                ),
            });
          }
          return frames;
        },
        { childID: child.id, nestedID: nested.id, siblingID: sibling.id },
      );
      const start = frames[0].y,
        end = frames.at(-1).y;
      assert.ok(start - end >= 60, 'Following rows move up by the collapsed row height');
      assert.ok(
        frames.filter((frame) => frame.y < start - 1 && frame.y > end + 1).length >= 3,
        'Collapse has multiple intermediate positions, not a delayed jump',
      );
      assert.ok(frames.some((frame) => frame.leaving && frame.opacity > 0 && frame.opacity < 1));
      assert.ok(
        frames
          .filter((frame) => frame.leaving)
          .every((frame) => frame.columnError < 2 && Math.abs(frame.rowOffset) <= 9),
        'Departing row retains its columns and position',
      );
      await row(nested.id).waitFor({ state: 'detached' });
      await page.getByRole('button', { name: '展开文件夹 课件', exact: true }).click();
      await row(nested.id).waitFor();
      await delay(260);
      // Rapid reversal must remove frozen leave geometry and keep a single row.
      await row(child.id)
        .locator('.folder-disclosure')
        .evaluate((button) => button.click());
      await delay(60);
      await row(child.id)
        .locator('.folder-disclosure')
        .evaluate((button) => button.click());
      await delay(300);
      assert.equal(await row(nested.id).count(), 1);
      assert.equal(
        await row(nested.id).evaluate((row) => row.inert || row.style.width !== ''),
        false,
      );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.getByRole('button', { name: '收起文件夹 课件', exact: true }).click();
      await row(nested.id).waitFor({ state: 'detached' });
      assert.equal(await page.locator('.material-row-leave-active').count(), 0);
      await page.getByRole('button', { name: '展开文件夹 课件', exact: true }).click();
      await row(nested.id).waitFor();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    },
  );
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
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await page.getByRole('button', { name: '取消选择', exact: true }).click();
      await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
    },
  );
  await check(
    'Search and category filters find collapsed descendants and keep expansion state',
    async () => {
      await page.getByRole('button', { name: '收起文件夹 教学网站', exact: true }).click();
      await page.getByLabel('搜索资料', { exact: true }).fill('关系');
      await row(nested.id).waitFor();
      await page.waitForFunction(
        () => document.querySelectorAll('tr[data-folder-id]').length === 2,
      );
      await page.getByRole('button', { name: '清除搜索', exact: true }).click();
      await row(nested.id).waitFor({ state: 'detached' });
      await page.getByRole('button', { name: '筛选资料', exact: true }).click();
      await page.getByLabel('类别筛选', { exact: true }).selectOption('教材');
      await row(nested.id).waitFor();
      await row(loose.id).waitFor({ state: 'detached' });
      await page.getByLabel('类别筛选', { exact: true }).selectOption('');
      await page.keyboard.press('Escape');
      await page.getByLabel('类别筛选', { exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.library-heading .subtle-count').innerText(), '3 份');
      await page.getByRole('button', { name: '编辑资料', exact: true }).click();
      await page.getByLabel('选择全部资料', { exact: true }).check();
      assert.match(await page.locator('.selection-bar').innerText(), /已选择 3 份/);
      await page.getByRole('button', { name: '取消选择', exact: true }).click();
      await page.getByRole('button', { name: '完成资料编辑', exact: true }).click();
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
      await waitSnapshot(
        (snapshot) =>
          snapshot.state.materials.find((material) => material.id === nested.id)?.folderID ===
          destination.id,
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
      await row(parent.id).locator('.folder-open').dblclick();
      await page.locator('.breadcrumb-bar').waitFor();
      await row(loose.id).waitFor({ state: 'detached' });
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
    'Inspector creates a linked plan and the course banner opens the real pending plan',
    async () => {
      await row(loose.id).click();
      await page.locator('.inspector-cover').waitFor();
      await page.getByRole('button', { name: '创建关联计划', exact: true }).click();
      const editor = page.getByRole('dialog', { name: '新建计划', exact: true });
      await editor.getByLabel('计划名称', { exact: true }).fill('资料关联回归计划');
      assert.deepEqual(
        await editor
          .getByLabel('关联资料', { exact: true })
          .evaluate((select) => Array.from(select.selectedOptions, (option) => option.value)),
        [loose.id],
      );
      await editor.getByLabel('需要标记完成', { exact: true }).check();
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await editor.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: '查看计划', exact: true }).click();
      const plans = page.getByRole('dialog', { name: '课程待完成计划', exact: true });
      await plans.getByText('资料关联回归计划', { exact: true }).waitFor();
      await plans.getByRole('button', { name: '关闭', exact: true }).click();
    },
  );
  await check(
    'Context-menu move protects the selected material draft until discard is confirmed',
    async () => {
      const notes = page.getByLabel('备注', { exact: true });
      const original = await page.evaluate(
        async (id) =>
          (await window.teachshelf.snapshot()).state.materials.find(
            (material) => material.id === id,
          ),
        loose.id,
      );
      const draft = '右键移动前保留的未保存备注';
      await notes.fill(draft);
      async function requestMove() {
        await row(loose.id).click({ button: 'right' });
        await page
          .getByRole('menu', { name: '资料操作', exact: true })
          .getByRole('menuitem', { name: '移动到…', exact: true })
          .click();
      }
      const confirmation = page.getByRole('dialog', {
        name: '丢弃未保存的资料修改？',
        exact: true,
      });
      await notes.press('Escape');
      await confirmation.getByRole('button', { name: '取消', exact: true }).click();
      await confirmation.waitFor({ state: 'hidden' });
      assert.equal(await notes.inputValue(), draft);
      const moveDialog = page.getByRole('dialog', { name: '移动资料', exact: true });
      await requestMove();
      await confirmation.waitFor();
      await confirmation.getByRole('button', { name: '取消', exact: true }).click();
      await confirmation.waitFor({ state: 'hidden' });
      assert.equal(await moveDialog.count(), 0);
      assert.equal(await notes.inputValue(), draft);
      assert.equal(await row(loose.id).getAttribute('aria-selected'), 'true');
      await requestMove();
      await confirmation.getByRole('button', { name: '丢弃修改', exact: true }).click();
      await moveDialog.waitFor();
      await moveDialog.getByRole('button', { name: '取消', exact: true }).click();
      await moveDialog.waitFor({ state: 'hidden' });
      assert.equal(await notes.inputValue(), original.notes);
      assert.equal(await row(loose.id).getAttribute('aria-selected'), 'true');
      const after = await page.evaluate(
        async (id) =>
          (await window.teachshelf.snapshot()).state.materials.find(
            (material) => material.id === id,
          ),
        loose.id,
      );
      assert.deepEqual(
        after,
        original,
        'Cancelling the move must leave the committed record unchanged',
      );
    },
  );
  await check(
    'Name column resizes through its visible handle and folder context actions work',
    async () => {
      await page.getByRole('button', { name: '关闭资料信息', exact: true }).click();
      await page.locator('.material-inspector-drawer').waitFor({ state: 'detached' });
      const handle = page.getByRole('button', { name: '调整名称列宽', exact: true });
      const header = page.locator('.name-column');
      const before = (await header.boundingBox()).width;
      await handle.focus();
      // Pointer resizing starts from the current rendered width; keyboard resets have a 314pt baseline.
      const box = await handle.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 80, box.y + box.height / 2);
      await page.mouse.up();
      assert.ok(
        (await header.boundingBox()).width > before + 40,
        JSON.stringify({
          before,
          after: await header.boundingBox(),
          style: await header.getAttribute('style'),
          table: await page.locator('.materials-table').boundingBox(),
          handle: box,
        }),
      );
      const menu = page.getByRole('menu', { name: '文件夹操作', exact: true });
      for (const key of ['Escape', 'Tab']) {
        await row(parent.id).focus();
        await row(parent.id).click({ button: 'right' });
        await menu.getByRole('menuitem', { name: '进入文件夹', exact: true }).waitFor();
        await page.keyboard.press('ArrowDown');
        assert.match(await menu.locator('button:focus').innerText(), /^(展开|收起)文件夹$/);
        await page.keyboard.press(key);
        await menu.waitFor({ state: 'hidden' });
        assert.equal(
          await row(parent.id).evaluate((element) => element === document.activeElement),
          true,
          `${key} must return focus to the folder row; activeElement=${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 800))}`,
        );
      }
      await row(parent.id).click({ button: 'right' });
      await menu.getByRole('menuitem', { name: '进入文件夹', exact: true }).click();
      await page.locator('.breadcrumb-bar').waitFor();
      await page.getByRole('button', { name: '资料', exact: true }).click();
    },
  );
  await check('Custom order reorders siblings without relocating their files', async () => {
    await page.evaluate(({ id, courseID }) => window.teachshelf.moveMaterials([id], courseID), {
      id: nested.id,
      courseID: course.id,
    });
    await row(nested.id).waitFor();
    await page.getByLabel('排序', { exact: true }).selectOption('custom');
    await waitSnapshot(
      (snapshot) =>
        snapshot.state.courses.find((item) => item.id === course.id)?.materialSort === 'custom',
    );
    await page.getByText('课程排序已保存', { exact: true }).waitFor();
    await page.waitForFunction((id) => {
      const row = document.querySelector(`tr[data-browser-id="${id}"]`);
      return row && getComputedStyle(row).getPropertyValue('--row-depth').trim() === '0';
    }, nested.id);
    const before = await page.evaluate(
      async (id) =>
        (await window.teachshelf.snapshot()).state.materials.find((material) => material.id === id)
          .storedPath,
      nested.id,
    );
    const transfer = await page.evaluateHandle((id) => {
      const data = new DataTransfer();
      data.setData('application/x-teachshelf-ids', JSON.stringify([id]));
      return data;
    }, nested.id);
    await row(loose.id).dispatchEvent('drop', { dataTransfer: transfer });
    await transfer.dispose();
    await waitSnapshot(
      (snapshot) =>
        snapshot.state.materials.find((material) => material.id === nested.id).customOrder <
        snapshot.state.materials.find((material) => material.id === loose.id).customOrder,
    );
    assert.equal(
      await page.evaluate(
        async (id) =>
          (await window.teachshelf.snapshot()).state.materials.find(
            (material) => material.id === id,
          ).storedPath,
        nested.id,
      ),
      before,
    );
    await page.evaluate(
      ({ id, courseID, folderID }) => window.teachshelf.moveMaterials([id], courseID, folderID),
      { id: nested.id, courseID: course.id, folderID: destination.id },
    );
    await page.getByLabel('排序', { exact: true }).selectOption('time');
    await waitSnapshot(
      (snapshot) =>
        snapshot.state.courses.find((item) => item.id === course.id)?.materialSort === 'time',
    );
  });
  await check(
    'Relinking a missing external reference preserves its record and associated plan',
    async () => {
      await row(loose.id).click();
      // Row selection awaits the draft leave guard. Inspect the committed UI
      // state before toggling, or a delayed selection can open the drawer just
      // before the test's click closes it again.
      await page.waitForFunction((id) => {
        const selected = document.querySelectorAll('tr[data-browser-id][aria-selected="true"]');
        return selected.length === 1 && selected[0].getAttribute('data-browser-id') === id;
      }, loose.id);
      const info = page.getByRole('button', { name: '资料信息', exact: true });
      if ((await info.getAttribute('aria-pressed')) !== 'true') await info.click();
      await page.locator('.material-inspector-drawer').waitFor();
      const snapshot = await page.evaluate(() => window.teachshelf.snapshot());
      const record = snapshot.state.materials.find((material) => material.id === loose.id);
      await fs.rename(
        record.isManaged ? path.join(snapshot.root, record.storedPath) : record.storedPath,
        path.join(root, 'missing-original.txt'),
      );
      await page.evaluate(() => window.teachshelf.sync());
      await waitSnapshot(
        (snapshot) =>
          snapshot.state.materials.find((material) => material.id === loose.id)?.isMissing,
      );
      await page.getByRole('button', { name: '重新定位文件…', exact: true }).waitFor();
      const replacement = path.join(root, '重新定位提纲.txt');
      await fs.writeFile(replacement, '已重新定位的提纲');
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, replacement);
      await page.getByRole('button', { name: '重新定位文件…', exact: true }).click();
      const after = await waitSnapshot((snapshot) => {
        const material = snapshot.state.materials.find((item) => item.id === loose.id);
        return material.storedPath === replacement && !material.isMissing;
      });
      assert.equal(
        after.state.materials.find((material) => material.id === loose.id).title,
        record.title,
      );
      assert.ok(
        after.state.tasks.some(
          (task) => task.title === '资料关联回归计划' && task.materialIDs.includes(loose.id),
        ),
      );
      assert.equal(
        await fs.readFile(
          after.state.materials.find((material) => material.id === loose.id).storedPath,
          'utf8',
        ),
        '已重新定位的提纲',
      );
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
      const expand = page.getByRole('button', { name: '展开文件夹 练习', exact: true });
      if (await expand.isVisible()) await expand.click();
      await row(nested.id).waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      const name = await row(nested.id).locator('.material-name strong').boundingBox();
      assert.ok(name.width > 80);
      await page.screenshot({ path: path.join(evidence, 'materials-tree-dark-compact.png') });
      await page.getByRole('button', { name: '关闭资料信息', exact: true }).click();
      await page.locator('.material-inspector-drawer').waitFor({ state: 'detached' });
      await row(parent.id).locator('.folder-open').hover();
      await delay(200);
      await page.screenshot({ path: path.join(evidence, 'folder-highlight-dark.png') });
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
