/** Exercise course and plan editors and their stacked discard dialogs in a temporary library. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';
import { accentPresets } from '../shared/appearance.ts';
import { jumpScheduleDate, planDateTime } from './schedule-ui.mjs';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-draft-')));
let app;
try {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  try {
    await repo.createCourse({ name: '高等数学' });
    await repo.savePlan({
      title: '每周复习',
      startsAt: '2026-11-16T09:00:00+08:00',
      endsAt: '2026-11-16T10:00:00+08:00',
      hasExecutionTime: true,
      isAllDay: false,
      repeatRule: { frequency: 'weekly', interval: 1 },
    });
  } finally {
    await repo.close();
  }
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('.app-body');
  if (process.env.TEACHSHELL_BACKGROUND_TEST === '1' && !process.env.TEACHSHELF_EXECUTABLE) {
    const hidden = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((win) => !win.isVisible() && !win.isFocused()),
    );
    assert.ok(hidden, 'Background tests must leave the desktop alone');
  }
  const button = (name, parent = page) => parent.getByRole('button', { name, exact: true });
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const discard = dialog('丢弃未保存的计划修改？');
  const revision = () => page.evaluate(async () => (await window.teachshelf.snapshot()).revision);
  const before = await revision();
  const courseDiscard = dialog('丢弃未保存的课程修改？');
  for (const editing of [false, true]) {
    const editor = dialog(editing ? '编辑课程' : '新建课程');
    await button(editing ? '编辑课程 高等数学' : '新建课程', page.locator('.sidebar')).click();
    const field = editor.getByLabel('课程名称', { exact: true });
    assert.ok(await field.evaluate((el) => el === document.activeElement));
    const original = await field.inputValue();
    await field.fill('尚未保存');
    await page.keyboard.press('Escape');
    assert.ok(await button('取消', courseDiscard).evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    await courseDiscard.waitFor({ state: 'detached' });
    assert.ok(await field.evaluate((el) => el === document.activeElement));
    assert.equal(await field.inputValue(), '尚未保存');
    await button('关闭', editor).click();
    await button('取消', courseDiscard).click();
    await page.mouse.click(8, 250);
    await courseDiscard.waitFor();
    await page.keyboard.press('Escape');
    await courseDiscard.waitFor({ state: 'detached' });
    assert.equal(await field.inputValue(), '尚未保存');
    const palette = editor.getByRole('group', { name: '课程预设颜色' });
    const picker = editor.getByLabel('课程颜色', { exact: true });
    assert.deepEqual(
      await palette.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.title)),
      accentPresets.map(([label]) => label),
    );
    assert.ok(await palette.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await button('鸢尾紫', palette).click();
    assert.equal(await picker.inputValue(), '#8058a1');
    assert.equal(await button('鸢尾紫', palette).getAttribute('aria-pressed'), 'true');
    if (editing) {
      await field.fill(original);
      await button('归档课程', editor).click();
      await button('取消', courseDiscard).click();
      await picker.fill('#39786b');
      assert.equal(await button('松柏绿', palette).getAttribute('aria-pressed'), 'true');
      await button('取消', editor).click();
    } else {
      await button('取消', editor).click();
      await button('丢弃修改', courseDiscard).click();
    }
    await editor.waitFor({ state: 'detached' });
    assert.equal(await revision(), before);
  }
  console.log('PASS Course dismissal preserves drafts until explicitly discarded or reverted');
  await button('计划', page.locator('.sidebar')).click();
  await button('计划日程视图').click();
  await jumpScheduleDate(page, '2026-11-23');

  const create = dialog('新建计划');
  const title = create.getByLabel('计划名称', { exact: true });
  await button('新建计划').click();
  assert.ok(await title.evaluate((el) => el === document.activeElement));
  await page.keyboard.insertText('临时标题');
  assert.equal(await title.inputValue(), '临时标题');
  await title.fill('');
  await page.keyboard.press('Escape');
  await create.waitFor({ state: 'hidden' });
  assert.equal(await discard.count(), 0);

  await button('新建计划').click();
  await title.fill('不应消失');
  const end = planDateTime(create, '结束').time;
  await end.fill('');
  assert.ok(await button('保存', create).isDisabled());
  await title.press('Escape');
  await discard.waitFor();
  assert.ok(await button('取消', discard).evaluate((el) => el === document.activeElement));
  assert.ok(
    await button('丢弃修改', discard).evaluate((el) => {
      const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number);
      return r > g && r > b;
    }),
  );
  await page.keyboard.press('Escape');
  await discard.waitFor({ state: 'detached' });
  assert.ok(await title.evaluate((el) => el === document.activeElement));
  assert.equal(await title.inputValue(), '不应消失');
  assert.equal(await end.inputValue(), '');
  await page.mouse.click(8, 250);
  await button('取消', discard).click();
  await button('关闭', create).click();
  await discard.waitFor();
  await page.keyboard.press('Enter');
  await discard.waitFor({ state: 'detached' });
  assert.equal(await title.inputValue(), '不应消失');
  await button('取消', create).click();
  await button('丢弃修改', discard).click();
  await create.waitFor({ state: 'detached' });
  console.log(
    'PASS Unchanged forms close directly and incomplete drafts survive accidental dismissal',
  );

  await button('编辑计划 每周复习', page.locator('.schedule-day-view')).click();
  const edit = dialog('编辑计划');
  const scope = edit.getByLabel('修改范围', { exact: true });
  const name = edit.getByLabel('计划名称', { exact: true });
  const start = planDateTime(edit, '开始');
  assert.equal(await scope.inputValue(), 'thisOccurrence');
  await name.fill('仅本次草稿');
  await scope.selectOption('all');
  await button('取消', discard).click();
  assert.equal(await scope.inputValue(), 'thisOccurrence');
  assert.equal(await name.inputValue(), '仅本次草稿');
  assert.equal(await start.inputValue(), '2026-11-23T09:00');
  await scope.selectOption('all');
  await button('丢弃修改', discard).click();
  assert.equal(await scope.inputValue(), 'all');
  assert.equal(await start.inputValue(), '2026-11-16T09:00');
  assert.equal(await name.inputValue(), '每周复习');
  await start.time.fill('');
  await scope.selectOption('thisAndFuture');
  await button('取消', discard).click();
  assert.equal(await scope.inputValue(), 'all');
  assert.equal(await start.time.inputValue(), '');
  await scope.selectOption('thisAndFuture');
  await button('丢弃修改', discard).click();
  assert.equal(await scope.inputValue(), 'thisAndFuture');
  assert.equal(await start.inputValue(), '2026-11-23T09:00');
  await button('取消', edit).click();
  await edit.waitFor({ state: 'detached' });
  assert.equal(await revision(), before);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Recurrence scope resets only after consent and never writes the discarded draft',
  );
} finally {
  if (app) {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
