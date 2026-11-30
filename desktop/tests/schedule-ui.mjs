/** Public calendar controls shared by UI regressions. */
export async function jumpScheduleDate(page, day) {
  await page.getByRole('button', { name: '跳转到日期', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '跳转到日期', exact: true });
  await dialog.getByLabel('跳转日期', { exact: true }).fill(day.length === 7 ? day + '-01' : day);
  await dialog.getByRole('button', { name: '跳转', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !document.querySelector('.modal-backdrop'));
}
export async function selectedScheduleDate(page) {
  return page.locator('.schedule-workspace').getAttribute('data-day');
}
export async function selectedScheduleMonth(page) {
  return (await selectedScheduleDate(page)).slice(0, 7);
}
export async function selectScheduleMode(page, name) {
  await page
    .getByRole('group', { name: '计划视图', exact: true })
    .getByRole('button', { name, exact: true })
    .click();
  const selector = {
    计划月历视图: '.month-board',
    查看课表: '.timeline-board',
    计划日程视图: '.schedule-day-view',
  }[name];
  await page.locator(selector).waitFor();
}
