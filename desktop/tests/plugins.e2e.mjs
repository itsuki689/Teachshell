/** Browser plugin unavailable: real Electron UI/IPC, isolated libraries and offline school pages. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { legacyWebsiteFixture } from './fixtures/legacy-website.ts';
import { Repository } from '../electron/services/storage/repository.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.TEACHSHELF_EXECUTABLE;
if (executable && !path.isAbsolute(executable)) throw new Error('Expected absolute executable');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plugins-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR ?? os.tmpdir();
await fs.mkdir(evidence, { recursive: true });
const fixture = await legacyWebsiteFixture(root);
const original = JSON.parse(JSON.stringify(fixture.repo.state));
const library = fixture.repo.root;
await fixture.repo.close();
const secondLibrary = path.join(root, 'SecondLibrary');
const second = await Repository.open(secondLibrary, { create: true });
await second.createCourse({ name: '独立插件策略资料库' });
await second.close();
const pluginID = 'nju-undergraduate-timetable';
const entryURL = 'https://ehallapp.nju.edu.cn/jwapp/sys/wdkb/*default/index.do';
const runKind = executable ? 'packaged' : 'source';
let app, page, originalPolicy;
const steps = [],
  errors = [];
const entry = (id) => page.locator(`button[data-plugin-entry="${id}"]`);
const card = () => page.locator(`article[data-plugin-id="${pluginID}"]`);
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const plugin = () =>
  page.evaluate(
    async (id) => (await window.teachshelf.listPlugins()).find((p) => p.manifest.id === id),
    pluginID,
  );
const idle = () => page.waitForFunction(() => !document.querySelector('.statusbar .spinning'));
async function until(read, predicate, description) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const value = await read();
    if (predicate(value)) return value;
    await page.waitForTimeout(20);
  }
  throw new Error('Timed out waiting for ' + description);
}
async function check(name, action) {
  await action();
  steps.push(name);
  console.log('PASS', name);
}
async function launch() {
  app = await _electron.launch({
    executablePath: executable ?? electron,
    args: executable ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.locator('.app-body').waitFor();
  await idle();
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function openCatalog() {
  const tab = page.getByRole('tab', { name: '插件', exact: true });
  if (!(await tab.isVisible()))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await tab.click();
  await page.getByRole('region', { name: '插件管理' }).waitFor();
  await idle();
}
async function openSettings() {
  await openCatalog();
  if (!(await card().isVisible())) await entry(pluginID).click();
  await card().getByRole('tab', { name: '设置', exact: true }).click();
  await idle();
}
async function installSchoolFixture() {
  const active = await snapshot();
  const scope = createHash('sha256').update(active.root).digest('hex').slice(0, 16);
  await app.evaluate(async ({ session }, scope) => {
    const isolated = session.fromPartition('teachshelf-' + scope + '-timetable');
    if (await isolated.protocol.isProtocolHandled('https'))
      await isolated.protocol.unhandle('https');
    await isolated.protocol.handle('https', (request) => {
      if (new URL(request.url).hostname !== 'ehallapp.nju.edu.cn')
        return new Response('Offline fixture only', { status: 403 });
      return new Response(
        '<!doctype html><title>插件课表验收</title><main><h2 id="dqxnxqkclb">2026 插件秋季</h2><table><tr><td>1</td><td>CSPLUGIN</td><td>插件隔离测试课程</td><td></td><td>测试教师</td><td></td><td>周一 1-2节 1-16周 教学楼101</td><td></td><td>保留课表备注</td><td></td><td></td></tr></table></main>',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    });
  }, scope);
}
async function openAndInspect() {
  await page.evaluate(({ id, url }) => window.teachshelf.openWebsite(url, id), {
    id: pluginID,
    url: entryURL,
  });
  return page.evaluate((id) => window.teachshelf.inspectWebsite(id), pluginID);
}
async function applyPolicy(patch) {
  const before = await plugin();
  const policy = {
    enabled: before.enabled,
    permissions: [...before.permissions],
    hosts: [...before.hosts],
    ...patch,
  };
  await page.evaluate(({ id, policy }) => window.teachshelf.setPluginPolicy(id, policy), {
    id: pluginID,
    policy,
  });
  await idle();
  return policy;
}
async function deniedImport(proposalID) {
  const before = (await snapshot()).state;
  const result = await page.evaluate(async (proposalID) => {
    try {
      await window.teachshelf.importTimetable(proposalID);
      return '';
    } catch (error) {
      return String(error);
    }
  }, proposalID);
  assert.ok(result, 'The host must reject an unauthorized or retired proposal');
  assert.deepEqual((await snapshot()).state, before);
}
async function windows() {
  return app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith('https:'))
        .length,
  );
}
async function switchLibrary(destination) {
  await app.evaluate(({ dialog }, destination) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [destination] });
  }, destination);
  await page.evaluate(() => window.teachshelf.openLibrary());
  await until(snapshot, (state) => state.root === destination, 'workspace switch');
  await idle();
}
async function failNextWebsiteCleanup() {
  const active = await snapshot();
  const scope = createHash('sha256').update(active.root).digest('hex').slice(0, 16);
  await app.evaluate(({ session }, scope) => {
    const isolated = session.fromPartition('teachshelf-' + scope + '-timetable'),
      original = isolated.clearStorageData;
    globalThis.pluginCleanupFailureSeen = false;
    isolated.clearStorageData = async function (...args) {
      isolated.clearStorageData = original;
      globalThis.pluginCleanupFailureSeen = true;
      throw new Error('Synthetic plugin session cleanup failure');
    };
  }, scope);
}

try {
  await launch();
  await check(
    'Existing built-in plugins retain their default grants without changing legacy data',
    async () => {
      const plugins = await page.evaluate(() => window.teachshelf.listPlugins());
      assert.deepEqual(
        plugins.map((p) => p.manifest.id),
        ['nju-teaching', pluginID],
      );
      assert.ok(plugins.every((p) => p.enabled));
      for (const p of plugins) {
        assert.deepEqual([...p.permissions].sort(), [...p.manifest.permissions].sort());
        assert.deepEqual([...p.hosts].sort(), [...p.manifest.allowedHosts].sort());
      }
      originalPolicy = {
        enabled: true,
        permissions: [...plugins[1].permissions],
        hosts: [...plugins[1].hosts],
      };
      assert.deepEqual((await snapshot()).state, original);
      await openCatalog();
      await entry(pluginID).waitFor();
      assert.equal(await page.locator('button[data-plugin-entry]').count(), 2);
      for (const { manifest } of plugins) {
        const item = entry(manifest.id);
        assert.equal(await item.getAttribute('aria-label'), manifest.name);
        assert.ok((await item.innerText()).includes(manifest.name));
        await item.locator('.plugin-icon svg').waitFor();
      }
      assert.equal(await page.locator('article[data-plugin-id]').count(), 0);
      assert.equal(await page.locator('[data-permission]').count(), 0);
      await page.screenshot({
        path: path.join(evidence, `teachshell-plugins-light-${runKind}.png`),
      });
    },
  );
  await check(
    'Plugin search, details, back navigation and settings keep both built-in plugins separate',
    async () => {
      const search = page.getByRole('searchbox', { name: '搜索插件' });
      await search.fill('未安装的插件');
      await page.getByText('没有匹配的插件', { exact: true }).waitFor();
      assert.equal(await page.locator('button[data-plugin-entry]').count(), 0);
      await search.fill('南京大学课表');
      await entry('nju-teaching').waitFor({ state: 'hidden' });
      await entry(pluginID).press('Enter');
      await card().getByRole('tab', { name: '详情', selected: true }).waitFor();
      assert.equal(await card().locator('[data-permission="timetable.import"]').isVisible(), false);
      await card().getByRole('button', { name: '返回插件列表' }).click();
      assert.equal(await search.inputValue(), '南京大学课表');
      assert.ok(await entry(pluginID).evaluate((el) => el === document.activeElement));
      await page.getByRole('button', { name: '清除搜索', exact: true }).click();
      await entry('nju-teaching').click();
      const teaching = page.locator('article[data-plugin-id="nju-teaching"]');
      await teaching.getByRole('tab', { name: '详情', exact: true }).press('ArrowRight');
      await teaching.getByRole('tab', { name: '设置', selected: true }).waitFor();
      await teaching.getByRole('region', { name: '教学网站登录记忆' }).waitFor();
      await teaching.locator('[data-permission="website.open"]').waitFor();
      assert.equal(await teaching.locator('[data-permission="timetable.import"]').count(), 0);
      await teaching.getByRole('button', { name: '返回插件列表' }).click();
      await entry(pluginID).click();
      await card().getByRole('tab', { name: '详情', selected: true }).waitFor();
      await card().getByRole('tab', { name: '设置', exact: true }).click();
      await card().locator('[data-permission="timetable.import"]').waitFor();
      assert.equal(await teaching.count(), 0);
      assert.equal(await card().getByRole('region', { name: '教学网站登录记忆' }).count(), 0);
      await page.screenshot({
        path: path.join(evidence, `teachshell-plugin-settings-light-${runKind}.png`),
      });
    },
  );
  await installSchoolFixture();
  let originalProposal, noImportProposal;
  await check(
    'Revoking import through the UI blocks both existing and new previews from writing',
    async () => {
      originalProposal = await openAndInspect();
      assert.equal(originalProposal.adapterID, pluginID);
      await card().locator('[data-permission="timetable.import"]').uncheck();
      await until(
        plugin,
        (p) => !p.permissions.includes('timetable.import'),
        'import grant revocation',
      );
      await idle();
      assert.equal(await card().locator('[data-permission="timetable.import"]').isChecked(), false);
      await deniedImport(originalProposal.proposalID);
      noImportProposal = await openAndInspect();
      await deniedImport(noImportProposal.proposalID);
      assert.equal((await snapshot()).state.timetableTerms.length, 0);
    },
  );
  await check(
    'Disabling closes the plugin window and re-enabling does not restore revoked permissions',
    async () => {
      assert.equal(await windows(), 1);
      await card().getByRole('button', { name: '停用南京大学课表', exact: true }).click();
      await until(plugin, (p) => !p.enabled && p.status === 'disabled', 'plugin disable');
      await idle();
      assert.equal(await windows(), 0);
      await card().getByRole('button', { name: '启用南京大学课表', exact: true }).click();
      await until(plugin, (p) => p.enabled, 'plugin enable');
      await idle();
      assert.equal((await plugin()).permissions.includes('timetable.import'), false);
      await card().locator('[data-permission="timetable.import"]').check();
      await until(
        plugin,
        (p) => p.permissions.includes('timetable.import'),
        'import grant restoration',
      );
      await idle();
      await deniedImport(originalProposal.proposalID);
      await deniedImport(noImportProposal.proposalID);
      const fresh = await openAndInspect();
      const result = await page.evaluate(
        (id) => window.teachshelf.importTimetable(id),
        fresh.proposalID,
      );
      assert.equal(result.summary.meetingsImported, 1);
      const state = (await snapshot()).state;
      assert.equal(state.timetableTerms[0].meetings[0].title, '插件隔离测试课程');
      assert.deepEqual(state.tasks, original.tasks);
      assert.deepEqual(state.materials, original.materials);
      assert.deepEqual(state.teachingConnections, original.teachingConnections);
    },
  );
  await check(
    'A rejected policy save restores the checkbox instead of displaying an uncommitted grant',
    async () => {
      await app.evaluate(({ ipcMain }) => {
        const key = 'teachshelf:setPluginPolicy',
          original = ipcMain._invokeHandlers.get(key);
        ipcMain.removeHandler(key);
        ipcMain.handle(key, () => {
          ipcMain.removeHandler(key);
          ipcMain.handle(key, original);
          throw new Error('Synthetic plugin policy write failure');
        });
      });
      const permission = card().locator('[data-permission="timetable.import"]');
      // Rejected saves intentionally restore the state before Playwright's uncheck assertion.
      await permission.click();
      await page
        .getByRole('alert')
        .filter({ hasText: 'Synthetic plugin policy write failure' })
        .waitFor();
      await idle();
      assert.equal(await permission.isChecked(), true);
      assert.equal((await plugin()).permissions.includes('timetable.import'), true);
      await page.getByRole('button', { name: '关闭错误提示', exact: true }).click();
    },
  );
  await check(
    'Revoking import after the real journal is staged aborts before the repository commits',
    async () => {
      await openAndInspect();
      await app.evaluate(async ({ BrowserWindow }) => {
        const school = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().startsWith('https://ehallapp.nju.edu.cn/'),
        );
        // Change the fixture's actual page: the production parser supplies the proposal.
        // Keep the existing course so a rejected update has no new course directories.
        await school.webContents.executeJavaScript(
          "document.querySelector('table tr').children[6].textContent = '周二 3-4节 1-16周 教学楼202'",
        );
      });
      const proposal = await page.evaluate((id) => window.teachshelf.inspectWebsite(id), pluginID);
      const before = await snapshot();
      const indexPath = path.join(before.root, 'library.json'),
        journalPath = path.join(before.root, '.desktop-transaction.json'),
        beforeBytes = await fs.readFile(indexPath);
      const materialBytes = await Promise.all(
        before.state.materials.map((material) =>
          fs.readFile(path.join(before.root, material.storedPath)),
        ),
      );
      await assert.rejects(fs.stat(journalPath), { code: 'ENOENT' });
      await app.evaluate((_electron, journalPath) => {
        const fs = process.getBuiltinModule('node:fs/promises'),
          original = fs.rename;
        let intercepted = false;
        globalThis.pluginImportJournalHeld = false;
        const gate = new Promise((resolve) => {
          globalThis.releasePluginImport = () => {
            fs.rename = original;
            resolve();
          };
        });
        fs.rename = async function (from, to, ...rest) {
          if (String(to) === journalPath && !intercepted) {
            intercepted = true;
            // atomicWrite has flushed the real temporary journal. commitTransaction
            // has not published it, applied file operations, or reached beforeCommit.
            globalThis.pluginImportJournal = JSON.parse(await fs.readFile(from, 'utf8'));
            globalThis.pluginImportJournalHeld = true;
            await gate;
          }
          return original.call(this, from, to, ...rest);
        };
      }, journalPath);
      await page.evaluate((proposalID) => {
        window.pluginImportSettled = false;
        window.pluginPendingImport = window.teachshelf.importTimetable(proposalID).then(
          (result) => {
            window.pluginImportSettled = true;
            return { result };
          },
          (error) => {
            window.pluginImportSettled = true;
            return { error: String(error) };
          },
        );
      }, proposal.proposalID);
      await until(
        () => app.evaluate(() => globalThis.pluginImportJournalHeld),
        Boolean,
        'real staged import journal before commit',
      );
      const staged = await app.evaluate(() => globalThis.pluginImportJournal);
      assert.equal(staged.before, createHash('sha256').update(beforeBytes).digest('hex'));
      assert.notEqual(staged.after, staged.before, 'The proposed schedule must change the index');
      assert.deepEqual(staged.ops, []);
      assert.deepEqual(await fs.readFile(indexPath), beforeBytes);
      const policy = {
        ...originalPolicy,
        permissions: originalPolicy.permissions.filter(
          (permission) => permission !== 'timetable.import',
        ),
      };
      await page.evaluate(
        ({ id, policy }) => {
          window.pluginRevocationSettled = false;
          window.pluginPendingRevocation = window.teachshelf.setPluginPolicy(id, policy).then(
            (result) => {
              window.pluginRevocationSettled = true;
              return { result };
            },
            (error) => {
              window.pluginRevocationSettled = true;
              return { error: String(error) };
            },
          );
        },
        { id: pluginID, policy },
      );
      await until(
        plugin,
        (current) => !current.permissions.includes('timetable.import'),
        'synchronous import revocation',
      );
      await until(windows, (count) => count === 0, 'revocation closes the importing plugin window');
      assert.deepEqual(
        await page.evaluate(() => [window.pluginImportSettled, window.pluginRevocationSettled]),
        [false, false],
        'Revocation must drain the real pending write before reporting completion',
      );
      await app.evaluate(() => globalThis.releasePluginImport());
      const [imported, revoked] = await page.evaluate(() =>
        Promise.all([window.pluginPendingImport, window.pluginPendingRevocation]),
      );
      assert.ok(imported.error);
      assert.equal(imported.result, undefined);
      assert.equal(revoked.error, undefined);
      assert.deepEqual((await snapshot()).state, before.state);
      assert.deepEqual(await fs.readFile(indexPath), beforeBytes);
      await assert.rejects(fs.stat(journalPath), { code: 'ENOENT' });
      for (const [index, material] of before.state.materials.entries())
        assert.deepEqual(
          await fs.readFile(path.join(before.root, material.storedPath)),
          materialBytes[index],
        );
      await applyPolicy(originalPolicy);
      await deniedImport(proposal.proposalID);
    },
  );
  await check(
    'Revoking a permission while the parser loads rejects the in-flight preview',
    async () => {
      await openAndInspect();
      await app.evaluate(() => {
        const fs = process.getBuiltinModule('node:fs/promises'),
          original = fs.readFile;
        globalThis.pluginParserHeld = false;
        const gate = new Promise((resolve) => {
          globalThis.releasePluginParser = () => {
            fs.readFile = original;
            resolve();
          };
        });
        fs.readFile = async function (file, ...rest) {
          const normalized = String(file).replaceAll('\\', '/');
          if (
            normalized.endsWith('/website-scripts/timetable.js') &&
            !globalThis.pluginParserHeld
          ) {
            globalThis.pluginParserHeld = true;
            await gate;
          }
          return original.call(this, file, ...rest);
        };
      });
      await page.evaluate((id) => {
        window.pluginPendingRead = window.teachshelf.inspectWebsite(id).then(
          (result) => ({ result }),
          (error) => ({ error: String(error) }),
        );
      }, pluginID);
      await until(
        () => app.evaluate(() => globalThis.pluginParserHeld),
        Boolean,
        'parser read gate',
      );
      const before = await plugin();
      const policy = {
        enabled: true,
        permissions: before.permissions.filter((p) => p !== 'timetable.read'),
        hosts: [...before.hosts],
      };
      await page.evaluate(
        ({ id, policy }) => {
          window.pluginPendingPolicy = window.teachshelf.setPluginPolicy(id, policy).then(
            (result) => ({ result }),
            (error) => ({ error: String(error) }),
          );
        },
        { id: pluginID, policy },
      );
      await until(
        windows,
        (count) => count === 0,
        'permission revocation closes the school window before draining',
      );
      await app.evaluate(() => globalThis.releasePluginParser());
      const result = await page.evaluate(() => window.pluginPendingRead);
      assert.ok(result.error);
      assert.equal(result.result, undefined);
      const changed = await page.evaluate(() => window.pluginPendingPolicy);
      assert.equal(changed.error, undefined);
      assert.equal((await plugin()).permissions.includes('timetable.read'), false);
      await applyPolicy(originalPolicy);
    },
  );
  for (const action of ['switch', 'restore']) {
    await check(
      `A failed website cleanup during ${action} rebuilds the original workspace session`,
      async () => {
        const before = await snapshot();
        const oldProposal = await openAndInspect();
        await failNextWebsiteCleanup();
        await app.evaluate(({ dialog }, destination) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [destination] });
          dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
        }, secondLibrary);
        const failure = await page.evaluate(
          async ({ action, guard }) => {
            try {
              if (action === 'restore') await window.teachshelf.restoreLibrary(guard);
              else await window.teachshelf.openLibrary();
              return '';
            } catch (error) {
              return String(error);
            }
          },
          { action, guard: { root: before.root, revision: before.revision } },
        );
        assert.match(failure, /Synthetic plugin session cleanup failure/);
        assert.equal(await app.evaluate(() => globalThis.pluginCleanupFailureSeen), true);
        const recovered = await snapshot();
        assert.equal(recovered.root, before.root);
        assert.equal(recovered.workspaceID, before.workspaceID);
        assert.deepEqual(recovered.state, before.state);
        const recoveredPlugin = await plugin();
        assert.equal(recoveredPlugin.status, 'inactive');
        assert.equal(recoveredPlugin.enabled, true);
        assert.deepEqual(recoveredPlugin.permissions, originalPolicy.permissions);
        await deniedImport(oldProposal.proposalID);
        const fresh = await openAndInspect();
        assert.ok(fresh.proposalID);
        assert.notEqual(fresh.proposalID, oldProposal.proposalID);
        assert.equal((await plugin()).status, 'active');
      },
    );
  }
  await check(
    'A successful in-place restore rotates the plugin session and rejects its earlier preview',
    async () => {
      const oldProposal = await openAndInspect();
      const before = await snapshot(),
        backup = path.join(root, 'PluginRestore.teachshelfbackup');
      await app.evaluate(({ dialog }, backup) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: backup });
      }, backup);
      await page.evaluate(() => window.teachshelf.backupLibrary());
      const backupBytes = await fs.readFile(path.join(backup, 'library.json'));
      await app.evaluate(({ dialog }, backup) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backup] });
        dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
      }, backup);
      await page.evaluate((guard) => window.teachshelf.restoreLibrary(guard), {
        root: before.root,
        revision: before.revision,
      });
      const restored = await snapshot();
      assert.equal(restored.root, before.root);
      assert.notEqual(restored.workspaceID, before.workspaceID);
      assert.deepEqual(await fs.readFile(path.join(restored.root, 'library.json')), backupBytes);
      assert.equal((await plugin()).enabled, true);
      assert.deepEqual((await plugin()).permissions, originalPolicy.permissions);
      await deniedImport(oldProposal.proposalID);
      const fresh = await openAndInspect();
      assert.ok(fresh.proposalID);
      assert.notEqual(fresh.proposalID, oldProposal.proposalID);
      assert.equal((await snapshot()).state.timetableTerms.length, 1);
    },
  );
  await check(
    'Domain revocation prevents opening and survives restart together with disabled state',
    async () => {
      await openSettings();
      await card().locator('[data-host="ehallapp.nju.edu.cn"]').uncheck();
      await until(plugin, (p) => !p.hosts.includes('ehallapp.nju.edu.cn'), 'host revocation');
      await idle();
      const denied = await page.evaluate(
        async ({ id, url }) => {
          try {
            await window.teachshelf.openWebsite(url, id);
            return '';
          } catch (error) {
            return String(error);
          }
        },
        { id: pluginID, url: entryURL },
      );
      assert.ok(denied);
      assert.equal(await windows(), 0);
      await card().getByRole('button', { name: '停用南京大学课表', exact: true }).click();
      await until(plugin, (p) => !p.enabled, 'persisted disable');
      await idle();
      await app.close();
      app = undefined;
      await launch();
      const restored = await plugin();
      assert.equal(restored.enabled, false);
      assert.equal(restored.hosts.includes('ehallapp.nju.edu.cn'), false);
      assert.equal((await snapshot()).state.timetableTerms.length, 1);
      await openSettings();
      assert.equal(await card().locator('[data-host="ehallapp.nju.edu.cn"]').isChecked(), false);
    },
  );
  await check(
    'Another library starts with independent policy and switching back retains the original grants',
    async () => {
      await switchLibrary(secondLibrary);
      const independent = await plugin();
      assert.equal(independent.enabled, true);
      assert.deepEqual([...independent.permissions].sort(), [...originalPolicy.permissions].sort());
      assert.deepEqual([...independent.hosts].sort(), [...originalPolicy.hosts].sort());
      await applyPolicy({
        permissions: independent.permissions.filter((p) => p !== 'timetable.import'),
      });
      await switchLibrary(library);
      const restored = await plugin();
      assert.equal(restored.enabled, false);
      assert.equal(restored.hosts.includes('ehallapp.nju.edu.cn'), false);
      assert.equal(restored.permissions.includes('timetable.import'), true);
      const state = (await snapshot()).state;
      assert.deepEqual(state.tasks, original.tasks);
      assert.deepEqual(state.materials, original.materials);
      for (const material of original.materials)
        assert.equal(
          await fs.readFile(path.join(library, material.storedPath), 'utf8'),
          material.id === fixture.first ? 'version one' : 'version two',
        );
    },
  );
  await check(
    'Plugin settings remain usable in a minimum dark window with healthy renderer and real app identity',
    async () => {
      await openSettings();
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().startsWith('file:'))
          .setSize(1020, 680),
      );
      await page.evaluate(() => window.teachshelf.saveSettings({ theme: 'dark' }));
      await page.waitForFunction(() => !document.querySelector('.appearance-curtain'));
      await card().scrollIntoViewIfNeeded();
      const dimensions = await page.evaluate(() => {
        const settings = document.querySelector('.settings-workspace');
        return {
          width: settings.clientWidth,
          scrollWidth: settings.scrollWidth,
          viewport: innerWidth,
        };
      });
      assert.ok(dimensions.scrollWidth <= dimensions.width + 1);
      assert.match(page.url(), /index\.html$/);
      assert.match(await page.title(), /Teachshell/);
      assert.ok((await page.locator('.app-body').innerText()).length > 100);
      assert.equal(await page.locator('vite-error-overlay').count(), 0);
      assert.deepEqual(errors, []);
      await page.screenshot({
        path: path.join(evidence, `teachshell-plugins-dark-${runKind}.png`),
      });
    },
  );
  await fs.writeFile(
    path.join(evidence, `teachshell-plugins-${runKind}.json`),
    JSON.stringify(
      { passed: steps.length, steps, errors, executable: executable ?? 'source' },
      null,
      2,
    ),
  );
} finally {
  if (app) {
    await app.evaluate(() => globalThis.releasePluginParser?.()).catch(() => {});
    await app.evaluate(() => globalThis.releasePluginImport?.()).catch(() => {});
    await app.close();
  }
  await fs.rm(root, { recursive: true, force: true });
}
