/** Navigate through the same public controls as the user in an isolated test library. */
export async function openWorkspace(page, name) {
  const sidebar = page.locator('.sidebar');
  const button = (scope, label) => scope.getByRole('button', { name: label, exact: true });
  if (name === '提醒') {
    await page.locator('[data-toolbar-action="reminders"]').click();
  } else if (name === '待完成计划') {
    // The dedicated pending list is still available as an optional toolbar action.
    const pending = page.locator('[data-toolbar-action="pendingTasks"]');
    if (!(await pending.count())) {
      await page.locator('[data-toolbar-action="settings"]').click();
      await page.getByRole('tab', { name: '顶栏', exact: true }).click();
      await button(page, '添加待完成计划').click();
    }
    await pending.click();
  } else if (name === '作业文件夹') {
    await button(sidebar, '作业中心').click();
    await button(page.getByRole('region', { name: '作业中心' }), name).click();
  } else if (['我的收藏', '最近打开', '未分类'].includes(name)) {
    await button(page, '筛选资料').click();
    await button(page.getByRole('group', { name: '资料范围' }), name).click();
  } else {
    await button(sidebar, name).click();
  }
}
