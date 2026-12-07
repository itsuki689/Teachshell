/** Browser plugin not available: actual Electron UI/IPC, offline HTTPS fixtures, no user data. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { legacyWebsiteFixture } from './fixtures/legacy-website.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'website-access-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR ?? os.tmpdir();
await fs.mkdir(evidence, { recursive: true });
const fixture = await legacyWebsiteFixture(root);
const original = JSON.parse(JSON.stringify(fixture.repo.state));
const library = fixture.repo.root;
await fixture.repo.close();
// A formerly enabled scheduler must never reactivate after upgrading.
const pref = path.join(
  root,
  'app-data',
  'WebsitePreferences',
  `background-sync-${createHash('sha256').update(library).digest('hex')}.json`,
);
await fs.mkdir(path.dirname(pref), { recursive: true });
const oldPreferences = JSON.stringify({ enabled: true, intervalMinutes: 5 });
await fs.writeFile(pref, oldPreferences);
let app, page;
const errors = [],
  steps = [];
const removed = [
  'importWebsite',
  'connectWebsite',
  'disconnectWebsite',
  'updateWebsiteOptions',
  'previewWebsiteAssignment',
  'applyWebsiteAssignment',
  'resolveWebsiteDeadline',
  'checkWebsiteBatch',
  'applyWebsiteBatch',
  'cancelWebsiteBatch',
  'websiteBackgroundStatus',
  'saveWebsiteBackground',
  'discardWebsiteReview',
];
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const idle = () => page.waitForFunction(() => !document.querySelector('.statusbar .spinning'));
async function check(name, run) {
  await run();
  steps.push(name);
  console.log('PASS', name);
}
async function launch() {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  await idle();
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function openTools() {
  await page.locator('[data-toolbar-action=create]').click();
  await page.getByRole('menuitem', { name: '连接教学网站…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '教学网站', exact: true });
  await dialog.waitFor();
  return dialog;
}
try {
  await launch();
  await check('Registry metadata and unknown adapter rejection use real IPC', async () => {
    const adapters = await page.evaluate(() => window.teachshelf.listWebsiteAdapters());
    assert.deepEqual(
      adapters.map((a) => a.id),
      ['nju-teaching', 'nju-undergraduate-timetable'],
    );
    assert.equal(adapters[0].canRememberLogin, true);
    assert.equal(adapters[1].canRememberLogin, false);
    assert.equal(
      adapters.some((a) => 'parser' in a || 'allowedHosts' in a),
      false,
    );
    for (const method of ['open', 'inspect']) {
      const error = await page.evaluate(async (method) => {
        try {
          if (method === 'open')
            await window.teachshelf.openWebsite('https://ehallapp.nju.edu.cn/', 'unknown-school');
          else await window.teachshelf.inspectWebsite('unknown-school');
          return '';
        } catch (e) {
          return String(e);
        }
      }, method);
      assert.match(error, /未注册/);
    }
  });
  await check(
    'Legacy data survives launch; removed preload API and main IPC channels are absent',
    async () => {
      assert.deepEqual((await snapshot()).state, original);
      assert.deepEqual(
        await page.evaluate((names) => names.filter((n) => n in window.teachshelf), removed),
        [],
      );
      assert.deepEqual(
        await app.evaluate(
          ({ ipcMain }, names) =>
            names.filter((n) => ipcMain._invokeHandlers.has('teachshelf:' + n)),
          removed,
        ),
        [],
      );
      const denied = await page.evaluate(async () => {
        try {
          await window.teachshelf.inspectWebsite('teaching');
          return '';
        } catch (e) {
          return String(e);
        }
      });
      assert.match(denied, /仅支持浏览/);
      assert.equal(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
      );
      assert.equal(await fs.readFile(pref, 'utf8'), oldPreferences);
    },
  );
  const scope = createHash('sha256').update(library).digest('hex').slice(0, 16);
  await app.evaluate(
    async ({ session }, { scope }) => {
      globalThis.websiteRequests = [];
      for (const kind of ['teaching', 'timetable'])
        await session
          .fromPartition('teachshelf-' + scope + '-' + kind)
          .protocol.handle('https', (request) => {
            globalThis.websiteRequests.push(request.url);
            const url = new URL(request.url);
            if (url.hostname === 'selearning.nju.edu.cn')
              return new Response(
                '<!doctype html><title>教学平台验收</title><nav class="usermenu"><a href="/user/profile.php?id=99">测试账号</a></nav><h1>课程与作业</h1><a href="/mod/assign/view.php?id=91">作业</a><a href="https://evil.example/">站外链接</a>',
                { headers: { 'content-type': 'text/html; charset=utf-8' } },
              );
            if (url.hostname === 'ehallapp.nju.edu.cn')
              return new Response(
                '<!doctype html><title>课表验收</title><main><h2 id="dqxnxqkclb">2026 秋季验收</h2><table><tr><td>1</td><td>CS101</td><td>离散数学</td><td></td><td>测试教师</td><td></td><td>周一 1-2节 1-16周 教学楼101</td><td></td><td>课表备注</td><td></td><td></td></tr></table></main>',
                { headers: { 'content-type': 'text/html; charset=utf-8' } },
              );
            return new Response('blocked', { status: 403 });
          });
    },
    { scope },
  );
  let dialog = await openTools();
  await check(
    'Teaching entry keeps login browsing but has no course import, review or polling controls',
    async () => {
      await dialog.getByLabel('记住此资料库的教学网站登录', { exact: true }).waitFor();
      for (const label of [
        '读取当前页面',
        '读取当前课表',
        '全部课程更新',
        '批量检查课程更新',
        '导入选中资料',
        '绑定当前网站课程',
      ])
        assert.equal(await dialog.getByRole('button', { name: label, exact: true }).count(), 0);
      assert.equal(await dialog.locator('.website-sidebar').count(), 0);
      const loginLayout = await dialog.locator('.remember-login').evaluate((node) => {
        const input = node.querySelector('input').getBoundingClientRect();
        const label = node.getBoundingClientRect();
        return {
          direction: getComputedStyle(node).flexDirection,
          deltaY: Math.abs(input.y + input.height / 2 - label.y - label.height / 2),
        };
      });
      assert.equal(loginLayout.direction, 'row');
      assert.ok(loginLayout.deltaY < 2);

      await dialog.getByRole('button', { name: '打开登录窗口', exact: true }).click();
      await idle();
      await page.waitForFunction(
        async () => (await window.teachshelf.websiteLoginStatus()).accountID === '99',
      );
      assert.deepEqual((await snapshot()).state, original);
      await page.screenshot({ path: path.join(evidence, 'teachshell-website-browsing.png') });
    },
  );
  await check(
    'Remote teaching page has no Node/preload bridge and off-domain navigation is blocked',
    async () => {
      const remote = app.windows().find((w) => w !== page);
      assert.ok(remote);
      assert.deepEqual(
        await remote.evaluate(() => [
          typeof window.require,
          typeof window.process,
          typeof window.teachshelf,
        ]),
        ['undefined', 'undefined', 'undefined'],
      );
      assert.equal(await remote.title(), '教学平台验收');
      await remote
        .getByText('站外链接', { exact: true })
        .click({ noWaitAfter: true, timeout: 5000 });
      assert.equal(new URL(remote.url()).hostname, 'selearning.nju.edu.cn');
      assert.equal(
        await app.evaluate(() =>
          globalThis.websiteRequests.some((u) => u.includes('evil.example')),
        ),
        false,
      );
      const prefs = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('https:'))
          .webContents.getLastWebPreferences(),
      );
      assert.equal(prefs.sandbox, true);
      assert.equal(prefs.contextIsolation, true);
      assert.equal(prefs.nodeIntegration, false);
      assert.ok(!prefs.preload);
    },
  );
  await check(
    'Timetable DOM read and explicit import still create the correct course and meeting',
    async () => {
      await dialog
        .getByLabel('网站类型', { exact: true })
        .selectOption('nju-undergraduate-timetable');
      assert.equal(await dialog.locator('.website-login').count(), 0);
      await dialog.getByRole('button', { name: '打开登录窗口', exact: true }).click();
      await idle();
      await dialog.getByRole('button', { name: '读取当前课表', exact: true }).click();
      await dialog.locator('.website-result').waitFor();
      assert.match(await dialog.locator('pre').innerText(), /离散数学/);
      assert.equal((await snapshot()).state.courses.length, original.courses.length);
      await page.screenshot({ path: path.join(evidence, 'teachshell-website-timetable.png') });
      await dialog.getByRole('button', { name: '导入本课表', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const state = (await snapshot()).state;
      assert.equal(state.timetableTerms.length, 1);
      const meeting = state.timetableTerms[0].meetings[0];
      assert.equal(meeting.title, '离散数学');
      assert.equal(meeting.weekday, 1);
      assert.equal(meeting.startSection, 1);
      assert.equal(meeting.sectionCount, 2);
      assert.equal(meeting.weeks.length, 16);
      assert.deepEqual(state.teachingConnections, original.teachingConnections);
      assert.deepEqual(state.tasks, original.tasks);
    },
  );
  await check(
    'Stale timetable approval is rejected, and minimum dark window stays usable',
    async () => {
      dialog = await openTools();
      await dialog
        .getByLabel('网站类型', { exact: true })
        .selectOption('nju-undergraduate-timetable');
      await dialog.getByRole('button', { name: '读取当前课表', exact: true }).click();
      await dialog.locator('.website-result').waitFor();
      const proposal = await page.evaluate(() => window.teachshelf.inspectWebsite('timetable'));
      assert.equal(proposal.adapterID, 'nju-undergraduate-timetable');
      await page.evaluate(() => window.teachshelf.createCourse({ name: '预览后的本地变化' }));
      await dialog.getByText('资料库已变化，请重新读取当前课表。', { exact: true }).waitFor();
      assert.equal(
        await dialog.getByRole('button', { name: '导入本课表', exact: true }).isDisabled(),
        true,
      );
      const rejection = await page.evaluate(async (id) => {
        try {
          await window.teachshelf.importTimetable(id);
          return '';
        } catch (e) {
          return String(e);
        }
      }, proposal.proposalID);
      assert.match(rejection, /资料库已变化/);
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('file:'))
          .setSize(980, 680),
      );
      await page.evaluate(() => window.teachshelf.saveSettings({ theme: 'dark' }));
      await page.waitForFunction(() => !document.querySelector('.appearance-curtain'));
      const bounds = await dialog.boundingBox(),
        viewport =
          page.viewportSize() ??
          (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
      assert.ok(
        bounds.x >= 0 &&
          bounds.y >= 0 &&
          bounds.x + bounds.width <= viewport.width + 1 &&
          bounds.y + bounds.height <= viewport.height + 1,
      );
      await page.screenshot({ path: path.join(evidence, 'teachshell-website-dark.png') });
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    },
  );
  await check(
    'Restart retains imported timetable and every old file and plan without remote work',
    async () => {
      await app.close();
      app = undefined;
      await launch();
      const state = (await snapshot()).state;
      assert.equal(state.timetableTerms.length, 1);
      assert.deepEqual(state.teachingConnections, original.teachingConnections);
      assert.deepEqual(state.tasks, original.tasks);
      for (const m of original.materials)
        assert.equal(
          await fs.readFile(path.join(library, m.storedPath), 'utf8'),
          m.id === fixture.first ? 'version one' : 'version two',
        );
      assert.equal(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
      );
      assert.equal(await fs.readFile(pref, 'utf8'), oldPreferences);
    },
  );
  await check('App identity, meaningful UI, console and framework health', async () => {
    assert.match(page.url(), /index.html$/);
    assert.match(await page.title(), /Teachshell/);
    assert.ok((await page.locator('.app-body').innerText()).length > 40);
    assert.equal(await page.locator('vite-error-overlay').count(), 0);
    assert.deepEqual(errors, []);
  });
  await fs.writeFile(
    path.join(evidence, 'teachshell-website-access-e2e.json'),
    JSON.stringify(
      {
        passed: steps.length,
        steps,
        errors,
        executable: process.env.TEACHSHELF_EXECUTABLE ?? 'source',
      },
      null,
      2,
    ),
  );
} finally {
  if (app) await app.close();
  await fs.rm(root, { recursive: true, force: true });
}
