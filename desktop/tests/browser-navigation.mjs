import assert from 'node:assert/strict';
import { assertSingleChoiceArrow } from './choice-ui.mjs';

export async function checkWorkspaceNavigation(page, capture) {
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const workspace = page.getByRole('navigation', { name: '工作区', exact: true });
  const sections = workspace.getByRole('button');
  const assistant = page.locator('.sidebar .assistant-link');
  const handle = page.getByRole('separator', { name: '调整侧栏宽度' });
  const library = button('全部资料', workspace);
  assert.deepEqual(await sections.allInnerTexts(), ['今日', '资料', '计划', '作业']);
  for (const size of ['Home', 'End']) {
    await handle.press(size);
    assert.ok(
      await sections.evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            node.scrollWidth <= node.clientWidth &&
            node.offsetTop === nodes[0].offsetTop &&
            Math.abs(node.offsetWidth - nodes[0].offsetWidth) <= 1,
        ),
      ),
    );
    const upper = await workspace.boundingBox();
    const lower = await assistant.boundingBox();
    assert.ok(lower.y >= upper.y + upper.height && lower.width >= upper.width - 10);
  }
  await assistant.click();
  await page.locator('.assistant-link[aria-current="page"]').waitFor();
  await button('计划', workspace).click();
  await button('计划列表视图').click();
  const plans = page.getByRole('dialog', { name: '计划列表', exact: true });
  await plans.getByLabel('计划状态筛选').selectOption('pending');
  assert.equal(await plans.getByLabel('计划状态筛选').inputValue(), 'pending');
  await button('完成', plans).click();
  await library.click();

  const toggle = button('筛选资料');
  const group = page.getByRole('group', { name: '资料范围' });
  const rows = page.locator('.materials-table tbody tr[data-browser-id]');
  const choose = async (name) => {
    await button(name, group).click();
    await group.waitFor({ state: 'hidden' });
  };
  const select = async (name, value) => {
    await page.getByLabel(name, { exact: true }).click();
    await page
      .locator('.choice-popup:popover-open')
      .getByRole('option', { name: value, exact: true })
      .click();
  };
  // TransitionGroup leaves previous rows mounted until the next paint.
  const expectCount = (count) =>
    page.waitForFunction(
      (n) => document.querySelectorAll('.materials-table tbody tr[data-browser-id]').length === n,
      count,
    );
  const only = async (title) => {
    await rows.filter({ hasText: title }).waitFor();
    await expectCount(1);
  };
  await select('排序', '最近打开');
  await expectCount(4);
  await select('排序', '最近添加');
  await toggle.click();
  assert.deepEqual(await group.getByRole('button').allInnerTexts(), [
    '全部',
    '收藏',
    '最近',
    '未分类',
  ]);
  await assertSingleChoiceArrow(page);
  await capture('navigation-filters');
  await choose('最近打开');
  await only('课堂笔记');
  assert.equal(await page.getByLabel('排序', { exact: true }).inputValue(), 'recent');
  assert.equal(await library.getAttribute('aria-current'), 'page');
  await toggle.click();
  await select('格式筛选', 'MD');
  await select('类别筛选', '课件');
  await choose('我的收藏');
  await expectCount(0);
  assert.equal(await toggle.innerText(), '收藏 · MD · 课件');
  assert.equal(await page.getByLabel('排序', { exact: true }).inputValue(), 'time');
  const search = page.getByLabel('搜索资料', { exact: true });
  await search.fill('笔记');
  await button('重置资料筛选').click();
  await page.getByRole('heading', { name: '全部资料', exact: true }).waitFor();
  assert.equal(await search.inputValue(), '笔记');
  await only('课堂笔记');
  await button('清除搜索').click();
  await expectCount(4);
  await button('后退').click();
  await only('遍历示意图');
  await button('前进').click();
  await expectCount(4);
  await page.locator('.course-row').filter({ hasText: '数据结构' }).click();
  await toggle.click();
  assert.equal(await button('未分类', group).count(), 0);
  await choose('我的收藏');
  await only('遍历示意图');
  await button('重置资料筛选').click();
  await expectCount(2);

  const note = rows.filter({ hasText: '课堂笔记' });
  await note.click();
  const notes = page.locator('.inspector').getByLabel('备注');
  const original = await notes.inputValue();
  const confirm = page.getByRole('dialog', { name: '丢弃未保存的资料修改？' });
  await notes.fill('保留未保存的草稿');
  await toggle.click();
  await select('格式筛选', 'PNG');
  await confirm.waitFor();
  assert.equal(await group.isVisible(), false, 'The filter panel must not cover the confirmation');
  await button('取消', confirm).click();
  assert.equal(await notes.inputValue(), '保留未保存的草稿');
  assert.equal(await toggle.innerText(), '筛选');
  await note.dragTo(library);
  await button('取消', confirm).click();
  assert.equal(await notes.inputValue(), '保留未保存的草稿');
  await expectCount(2);
  await notes.fill(original);
  await note.dragTo(library);
  await page.locator('.statusbar').getByText('资料已移动', { exact: true }).waitFor();
  await library.click();
  await toggle.click();
  await choose('未分类');
  await only('课堂笔记');
  await library.click();
  await expectCount(4);
  console.log(
    'PASS Workspace 4+1, pending plans, combined material filters, course scope and drag to unassigned',
  );
}
