/** Real settings/IPC/filesystem flow; only GitHub and OS download dispatch are substituted. */
import { _electron } from 'playwright';
import electronPath from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Repository } from '../electron/services/storage/repository.ts';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-update-ui-')));
const library = path.join(root, 'library');
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR ?? os.tmpdir();
await fs.mkdir(evidence, { recursive: true });
const executable = process.env.TEACHSHELF_EXECUTABLE;
const errors = [],
  steps = [];
let app, page;
async function check(name, action) {
  await action();
  steps.push(name);
  console.log('PASS', name);
}
async function launch() {
  app = await _electron.launch({
    executablePath: executable ?? electronPath,
    args: executable ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
    timeout: 30000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.waitForSelector('.app-body');
  assert.match(page.url(), /index\.html$/);
  assert.match(await page.title(), /Teachshell/);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await page.getByRole('tab', { name: '关于', exact: true }).click();
  await page.getByRole('button', { name: '检查新版本', exact: true }).waitFor();
}
async function mock() {
  await app.evaluate(({ dialog, shell }) => {
    globalThis.updateCalls = 0;
    globalThis.updateMode = 'new';
    globalThis.downloadURLs = [];
    globalThis.updateDialogResponse = 0;
    globalThis.fetch = async () => {
      globalThis.updateCalls++;
      if (globalThis.updateMode === 'slow')
        await new Promise((resolve) => {
          globalThis.finishUpdateCheck = resolve;
        });
      if (globalThis.updateMode === 'offline') throw new Error('synthetic offline');
      const version = globalThis.updateMode === 'old' ? '0.0.1' : '999.0.0';
      const base = 'https://github.com/itsuki689/Teachshell/releases';
      return Response.json({
        tag_name: `v${version}`,
        html_url: `${base}/tag/v${version}`,
        draft: false,
        prerelease: false,
        assets: ['win-x64.exe', 'mac-arm64.dmg'].map((suffix) => ({
          name: `Teachshell-${version}-${suffix}`,
          size: 120000000,
          state: 'uploaded',
          digest: `sha256:${'a'.repeat(64)}`,
          browser_download_url: `${base}/download/v${version}/Teachshell-${version}-${suffix}`,
        })),
      });
    };
    const originalDialog = dialog.showMessageBox;
    dialog.showMessageBox = async (...args) => {
      if (args.at(-1)?.title === '备份并下载更新')
        return { response: globalThis.updateDialogResponse, checkboxChecked: false };
      return originalDialog(...args);
    };
    shell.openExternal = async (url) => {
      globalThis.downloadURLs.push(url);
    };
  });
}
try {
  const repo = await Repository.open(library, { create: true });
  await repo.createCourse({ name: '升级后仍在的课程' });
  const source = path.join(root, '历史课件.txt');
  await fs.writeFile(source, '课件字节不会替换');
  await repo.importFiles([source], { courseID: repo.state.courses[0].id });
  await repo.close();
  await fs.writeFile(
    path.join(library, '.desktop-chat.json'),
    JSON.stringify({
      version: 1,
      messages: [{ id: 'old-user-message', role: 'user', content: '旧版聊天内容', createdAt: 1 }],
      wire: [{ role: 'user', content: '旧版聊天内容' }],
    }),
  );
  await fs.mkdir(path.join(root, 'app-data'));
  await fs.writeFile(
    path.join(root, 'app-data/desktop-settings.json'),
    JSON.stringify({ model: 'retained-model', libraryPath: library }),
  );
  await launch();
  await mock();
  await check('About shows retained old library and backup without contacting GitHub', async () => {
    await page
      .getByText('已识别旧版资料并保存升级前副本，继续使用原资料库。', { exact: true })
      .waitFor();
    const status = await page.evaluate(() => window.teachshelf.dataUpgradeStatus());
    assert.equal(status.libraryPath, library);
    assert.equal(status.state, 'upgraded');
    assert.equal(
      (await page.evaluate(() => window.teachshelf.chatHistory()))[0].content,
      '旧版聊天内容',
    );
    assert.ok(await fs.stat(path.join(status.backupPath, 'Library/library.json')));
    assert.equal(
      (await page.evaluate(() => window.teachshelf.settings())).ai.model,
      'retained-model',
    );
    assert.equal(await app.evaluate(() => globalThis.updateCalls), 0);
  });
  await check('Manual slow check responds immediately and prevents repeated clicks', async () => {
    await app.evaluate(() => {
      globalThis.updateMode = 'slow';
    });
    await page.getByRole('button', { name: '检查新版本', exact: true }).click();
    assert.equal(
      await page.getByRole('button', { name: '正在检查…', exact: true }).isDisabled(),
      true,
    );
    for (let i = 0; i < 200; i++) {
      if (await app.evaluate(() => !!globalThis.finishUpdateCheck)) break;
      await page.waitForTimeout(20);
    }
    await app.evaluate(() => globalThis.finishUpdateCheck());
    await page.getByText('发现新版本 999.0.0', { exact: true }).waitFor();
    assert.equal(await app.evaluate(() => globalThis.updateCalls), 1);
  });
  if (process.platform === 'win32' || (process.platform === 'darwin' && process.arch === 'arm64')) {
    const download = () => page.getByRole('button', { name: '备份并下载安装包', exact: true });
    await check('Cancel does not open browser or create another backup', async () => {
      const count = (await fs.readdir(path.join(root, 'app-data/UpgradeBackups'))).length;
      await download().click();
      await download().waitFor();
      assert.deepEqual(await app.evaluate(() => globalThis.downloadURLs), []);
      assert.equal((await fs.readdir(path.join(root, 'app-data/UpgradeBackups'))).length, count);
    });
    await check(
      'Backup failure keeps old bytes, shows retryable error and never opens download',
      async () => {
        await app.evaluate(() => {
          globalThis.updateDialogResponse = 1;
        });
        const base = path.join(root, 'app-data/UpgradeBackups');
        await fs.rename(base, base + '-hold');
        await fs.writeFile(base, 'synthetic obstruction');
        try {
          await download().click();
          await page.locator('.app-updates [role="alert"]').waitFor();
          assert.deepEqual(await app.evaluate(() => globalThis.downloadURLs), []);
          assert.equal(
            (await page.evaluate(() => window.teachshelf.snapshot())).state.courses[0].name,
            '升级后仍在的课程',
          );
        } finally {
          await fs.unlink(base);
          await fs.rename(base + '-hold', base);
        }
      },
    );
    await check(
      'Confirmed action copies data and settings before dispatching the platform installer URL',
      async () => {
        await download().click();
        await page.getByText(/已打开 Teachshell-999\.0\.0/).waitFor();
        const urls = await app.evaluate(() => globalThis.downloadURLs);
        assert.equal(urls.length, 1);
        assert.match(urls[0], process.platform === 'win32' ? /win-x64\.exe$/ : /mac-arm64\.dmg$/);
        const dirs = await fs.readdir(path.join(root, 'app-data/UpgradeBackups'));
        assert.equal(dirs.length, 2);
        for (const dir of dirs) {
          const backup = path.join(root, 'app-data/UpgradeBackups', dir);
          assert.equal(
            JSON.parse(await fs.readFile(path.join(backup, 'backup.json'), 'utf8')).complete,
            true,
          );
          const state = JSON.parse(
            await fs.readFile(path.join(backup, 'Library/library.json'), 'utf8'),
          );
          assert.equal(state.courses[0].name, '升级后仍在的课程');
          assert.equal(
            await fs.readFile(path.join(backup, 'Library', state.materials[0].storedPath), 'utf8'),
            '课件字节不会替换',
          );
        }
      },
    );
  } else await page.getByText('此平台暂无对应安装包。', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(evidence, 'teachshell-app-update.png') });
  await check(
    'Offline failure hides stale download and supports retry; older release does not downgrade',
    async () => {
      await app.evaluate(() => {
        globalThis.updateMode = 'offline';
      });
      await page.getByRole('button', { name: '检查新版本', exact: true }).click();
      await page.getByText(/synthetic offline/).waitFor();
      assert.equal(
        await page.getByRole('button', { name: '备份并下载安装包', exact: true }).count(),
        0,
      );
      await app.evaluate(() => {
        globalThis.updateMode = 'old';
      });
      await page.getByRole('button', { name: '检查新版本', exact: true }).click();
      await page.getByText(/已是最新版本/).waitFor();
      assert.equal(
        await page.getByRole('button', { name: '备份并下载安装包', exact: true }).count(),
        0,
      );
    },
  );
  const count = (await fs.readdir(path.join(root, 'app-data/UpgradeBackups'))).length;
  await app.close();
  app = undefined;
  await launch();
  await check('Restart reuses data and version record without another full copy', async () => {
    const status = await page.evaluate(() => window.teachshelf.dataUpgradeStatus());
    assert.equal(status.state, 'reused');
    assert.equal(
      (await page.evaluate(() => window.teachshelf.chatHistory()))[0].content,
      '旧版聊天内容',
    );
    assert.equal((await fs.readdir(path.join(root, 'app-data/UpgradeBackups'))).length, count);
    assert.equal(
      (await page.evaluate(() => window.teachshelf.snapshot())).state.courses[0].name,
      '升级后仍在的课程',
    );
  });
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, 'teachshell-app-update.json'),
    JSON.stringify({ steps, errors, mode: executable ? 'packaged' : 'source' }, null, 2),
  );
  console.log(`PASS ${steps.length} app update checks`);
} finally {
  await app?.close();
  await fs.rm(root, { recursive: true, force: true });
}
