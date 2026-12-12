/** Manual, opt-in smoke test. Run after building, then click the one silent
 * test notification while this script waits. No synthetic click is injected. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import electron from 'electron';
import { Repository } from '../electron/services/storage/repository.ts';

if (!process.argv.includes('--native'))
  throw new Error('显式传入 --native 才会发送一条系统测试通知。');
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(
  await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-native-reminder-')),
);
const profile = path.join(root, 'app-data');
const reading = {
  id: randomUUID(),
  name: '测试阅读库',
  kind: 'general',
  root: path.join(root, 'reading'),
};
const fall = {
  id: randomUUID(),
  name: '测试学期',
  kind: 'semester',
  root: path.join(root, 'term'),
  currentSemester: true,
};
const title = '作业提醒测试';
let app;
try {
  await fs.mkdir(profile);
  const ordinary = await Repository.open(reading.root, { create: true });
  await ordinary.close();
  const semester = await Repository.open(fall.root, { create: true });
  try {
    // One advance alert, ready on the first tick. A tested workspace can
    // post at most one real notification, even on a failed handoff.
    await semester.savePlan({
      title,
      kind: '作业',
      hasExecutionTime: false,
      showOnCalendar: false,
      deadline: new Date(Date.now() + 25 * 60000).toISOString(),
      deadlineIsAllDay: false,
      deadlineReminder: 30,
      repeatRule: { frequency: 'weekly', interval: 1 },
    });
  } finally {
    await semester.close();
  }
  await fs.writeFile(
    path.join(profile, 'desktop-settings.json'),
    JSON.stringify({ libraryPath: reading.root, libraries: [reading, fall] }),
  );
  const packaged = process.env.TEACHSHELF_EXECUTABLE;
  console.log('等待点击一条静音通知「【测试】测试学期 · 作业提醒测试」，最长 60 秒。');
  app = await _electron.launch({
    executablePath: packaged || electron,
    args: packaged ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root, TEACHSHELL_TEST_NATIVE_NOTIFICATIONS: '1' },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.locator('.app-body').waitFor();
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  const editor = page.getByRole('dialog', { name: '编辑计划', exact: true });
  const log = path.join(profile, 'reminder-history', fall.id + '.json');
  let previous = '';
  for (let i = 0; i < 120; i++) {
    const row = await fs
      .readFile(log, 'utf8')
      .then((data) => JSON.parse(data)[0])
      .catch(() => undefined);
    if (row && previous !== row.state) {
      console.log('Native feedback:', row.state, row.reason ?? '');
      previous = row.state;
      if (row.state === 'failed' || row.state === 'suppressed')
        throw new Error('未能向系统请求测试通知');
    }
    if (await editor.isVisible()) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(await editor.isVisible(), '未在 60 秒内观察到系统点击后打开编辑窗口');
  assert.equal((await page.evaluate(() => window.teachshelf.snapshot())).root, fall.root);
  assert.equal(await editor.getByLabel('计划名称').inputValue(), title);
  assert.equal(await editor.getByLabel('修改范围').inputValue(), 'thisOccurrence');
  const history = await page.evaluate(
    async () => (await window.teachshelf.reminderStatus()).history,
  );
  assert.equal(history.length, 1);
  assert.equal(history[0].state, 'clicked');
  await editor.getByRole('button', { name: '关闭', exact: true }).click();
  console.log(
    'PASS Native silent notification clicked, switched to the isolated semester, opened the correct occurrence.',
  );
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
