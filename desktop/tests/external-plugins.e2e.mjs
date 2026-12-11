/** Real application IPC/UI with signed temporary packages and offline school pages. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  canonicalPluginPayload,
  verifyPluginPackage,
} from '../electron/services/plugins/packages.ts';
import { pluginPermissionLabels } from '../shared/plugins.ts';
import { legacyWebsiteFixture } from './fixtures/legacy-website.ts';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.env.TEACHSHELF_EXECUTABLE;
if (executable && !path.isAbsolute(executable)) throw new Error('Expected absolute executable');
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-external-')));
const evidence = process.env.TEACHSHELF_SCREENSHOT_DIR ?? os.tmpdir();
await fs.mkdir(evidence, { recursive: true });
const fixture = await legacyWebsiteFixture(root);
const original = JSON.parse(JSON.stringify(fixture.repo.state));
const library = fixture.repo.root;
await fixture.repo.close();
const id = 'example-campus-plugin',
  name = '示例学校插件',
  entryURL = 'https://portal.example.edu/timetable',
  publisherName = '示例插件发布者';
const keys = generateKeyPairSync('ed25519'),
  foreignKeys = generateKeyPairSync('ed25519');
const fingerprint =
  'SHA256:' +
  createHash('sha256')
    .update(keys.publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
const storagePath = path.join(
  root,
  'app-data',
  'Plugins',
  createHash('sha256').update(library).digest('hex'),
  'storage-' + id + '.json',
);
const schedule = JSON.parse(
  await fs.readFile(path.join(desktop, 'tests/fixtures/other-school-timetable.json'), 'utf8'),
);
const code = (version, timetable) => `
  let pluginContext;
  globalThis.thirdPartyExecuted = true;
  globalThis.teachshellPlugin = {
    async activate(context) {
      pluginContext = context;
      const previous = await context.storage.get('activations') ?? 0;
      await context.storage.set('activations', previous + 1);
      await context.storage.set('lastVersion', ${JSON.stringify(version)});
      await context.storage.set('isolation', {
        process: typeof globalThis.process,
        require: typeof globalThis.require,
        appAPI: typeof globalThis.teachshelf
      });
    },
    deactivate() { pluginContext = undefined; }
    ${
      timetable
        ? `,
    renderPage({ root }) { root.textContent = '校园课表'; },
    async parseTimetable({ html, url }) {
      if (url !== ${JSON.stringify(entryURL)}) throw new Error('Unexpected school page');
      const document = new DOMParser().parseFromString(html, 'text/html');
      const data = JSON.parse(document.querySelector('#schedule').textContent);
      await pluginContext.storage.set('parsedURL', url);
      return data;
    }`
        : ''
    }
  };
`;
async function packageFile(version, timetable, keyPair = keys) {
  const payload = {
    formatVersion: 1,
    manifest: {
      id,
      name,
      description: '用于验收本地签名包、独立设置和受权课表读取的示例插件。',
      version,
      apiVersion: timetable ? 2 : 1,
      permissions: timetable
        ? [
            'storage',
            'website.open',
            'timetable.read',
            'timetable.import',
            'ui.pages',
            'plans.create',
          ]
        : ['storage'],
      ...(timetable ? { pages: [{ id: 'campus', title: '校园课表' }] } : {}),
      allowedHosts: timetable ? ['portal.example.edu'] : [],
    },
    publisher: {
      name: publisherName,
      publicKey: keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    },
    code: code(version, timetable),
    ...(timetable
      ? { adapter: { entryURL, kind: 'timetable', notice: '离线示例学校课表。' } }
      : {}),
  };
  const file = path.join(
    root,
    version + (keyPair === keys ? '' : '-foreign') + '.teachshell-plugin',
  );
  await fs.writeFile(
    file,
    JSON.stringify({
      ...payload,
      signature: sign(
        null,
        Buffer.from(canonicalPluginPayload(payload)),
        keyPair.privateKey,
      ).toString('base64'),
    }),
  );
  return file;
}
const firstPackage = await packageFile('1.0.0', false),
  secondPackage = await packageFile('2.0.0', true),
  foreignPackage = await packageFile('3.0.0', true, foreignKeys),
  exitPackage = await packageFile('3.0.0', false);
let app, page;
const steps = [],
  errors = [];
const entry = () => page.locator(`button[data-plugin-entry="${id}"]`);
const card = () => page.locator(`article[data-plugin-id="${id}"]`);
const snapshot = () => page.evaluate(() => window.teachshelf.snapshot());
const plugins = () => page.evaluate(() => window.teachshelf.listPlugins());
const plugin = async () => (await plugins()).find((item) => item.manifest.id === id);
const adapters = () => page.evaluate(() => window.teachshelf.listWebsiteAdapters());
const pageIDs = () =>
  page.evaluate(
    async (id) =>
      (await window.teachshelf.listPluginPages())
        .filter((item) => item.pluginID === id)
        .map((item) => item.pageID),
    id,
  );
const storage = async () => JSON.parse(await fs.readFile(storagePath, 'utf8'));
const idle = () => page.waitForFunction(() => !document.querySelector('.statusbar .spinning'));
async function until(read, predicate, description) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (predicate(value)) return value;
    } catch (error) {
      // Package changes rebuild the real host while ordinary IPC is suspended.
      // Only that explicit transient rejection may be retried; actual failures surface.
      if (!String(error).includes('资料库正在切换或关闭')) throw error;
    }
    await page.waitForTimeout(20);
  }
  throw new Error('Timed out waiting for ' + description);
}
async function check(description, action) {
  await action();
  steps.push(description);
  console.log('PASS', description);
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
async function openSettings() {
  const tab = page.getByRole('tab', { name: '插件', exact: true });
  if (!(await tab.isVisible()))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+,' : 'Control+,');
  await tab.click();
  await page.getByRole('region', { name: '插件管理' }).waitFor();
  await idle();
}
async function openDetails() {
  if (!(await card().isVisible())) await entry().click();
  await card().getByRole('tab', { name: '详情', exact: true }).click();
}
async function nativeDialogs(file, accepted = true) {
  await app.evaluate(
    ({ dialog }, { file, accepted }) => {
      globalThis.externalPluginDialogs = [];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      dialog.showMessageBox = async (_window, options) => {
        globalThis.externalPluginDialogs.push(options ?? _window);
        return { response: accepted ? 1 : 0, checkboxChecked: false };
      };
    },
    { file, accepted },
  );
}
async function confirmation() {
  return app.evaluate(() =>
    globalThis.externalPluginDialogs
      .map((item) => [item.title, item.message, item.detail].filter(Boolean).join('\n'))
      .join('\n'),
  );
}
async function install(file, version) {
  await nativeDialogs(file);
  await openSettings();
  await page.getByRole('button', { name: '安装或更新插件…', exact: true }).click();
  await until(plugin, (item) => item?.manifest.version === version, 'installed plugin ' + version);
  await idle();
  const text = await confirmation();
  assert.ok(text.includes(version));
  assert.ok(text.includes(publisherName));
  assert.ok(text.includes(fingerprint));
}
async function grant(permission) {
  await card().locator(`[data-permission="${permission}"]`).check();
  await until(plugin, (item) => item.permissions.includes(permission), 'permission ' + permission);
  await idle();
}
async function schoolFixture() {
  const scope = createHash('sha256')
    .update((await snapshot()).root)
    .digest('hex')
    .slice(0, 16);
  await app.evaluate(
    async ({ session }, { scope, id, schedule }) => {
      const isolated = session.fromPartition(`teachshelf-${scope}-${id}`);
      await isolated.protocol.handle('https', (request) => {
        if (new URL(request.url).hostname !== 'portal.example.edu')
          return new Response('Offline fixture only', { status: 403 });
        return new Response(
          '<!doctype html><title>示例学校课表</title><h1>示例学校</h1>' +
            '<pre id="schedule">' +
            JSON.stringify(schedule) +
            '</pre>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      });
    },
    { scope, id, schedule },
  );
}

try {
  await launch();
  await check(
    'Cancelling native approval does not install or authorize a selected signed package',
    async () => {
      await openSettings();
      await nativeDialogs(firstPackage, false);
      await page.getByRole('button', { name: '安装或更新插件…', exact: true }).click();
      await until(confirmation, (text) => text.includes(fingerprint), 'publisher approval');
      await idle();
      assert.equal(await plugin(), undefined);
      assert.deepEqual((await snapshot()).state, original);
    },
  );
  await check(
    'Local installation validates the publisher and starts disabled with no grants',
    async () => {
      await install(firstPackage, '1.0.0');
      const installed = await plugin();
      assert.equal(installed.manifest.apiVersion, 1);
      assert.equal(installed.source, 'external');
      assert.deepEqual(installed.publisher, { name: publisherName, fingerprint });
      assert.equal(installed.enabled, false);
      assert.deepEqual(installed.permissions, []);
      assert.deepEqual(installed.hosts, []);
      assert.equal(installed.status, 'disabled');
      assert.equal(
        (await adapters()).some((item) => item.id === id),
        false,
      );
      await assert.rejects(fs.stat(storagePath), { code: 'ENOENT' });
      await entry().click();
      await card().getByRole('tab', { name: '详情', selected: true }).waitFor();
      assert.ok((await card().innerText()).includes(fingerprint));
      await card().scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(
          evidence,
          `teachshell-external-light-${executable ? 'packaged' : 'source'}.png`,
        ),
      });
    },
  );
  await check(
    'Explicit storage authorization and activation run the signed code without Node or app APIs',
    async () => {
      await card().getByRole('tab', { name: '设置', exact: true }).click();
      await grant('storage');
      await card()
        .getByRole('button', { name: '启用' + name, exact: true })
        .click();
      await until(plugin, (item) => item.enabled && item.status === 'inactive', 'plugin enabled');
      await idle();
      await openDetails();
      await card()
        .getByRole('button', { name: '启动' + name, exact: true })
        .click();
      await until(plugin, (item) => item.status === 'active', 'sandbox activation');
      await idle();
      const saved = await storage();
      assert.equal(saved.activations, 1);
      assert.equal(saved.lastVersion, '1.0.0');
      assert.deepEqual(saved.isolation, {
        process: 'undefined',
        require: 'undefined',
        appAPI: 'undefined',
      });
      assert.deepEqual((await snapshot()).state, original);
    },
  );
  await check(
    'A same-key v1 to v2 upgrade retains storage and requires separate page and plan grants',
    async () => {
      await install(secondPackage, '2.0.0');
      const updated = await plugin();
      assert.equal(updated.manifest.apiVersion, 2);
      assert.equal(updated.publisher.fingerprint, fingerprint);
      assert.equal(updated.enabled, true);
      assert.deepEqual(updated.permissions, ['storage']);
      assert.deepEqual(updated.hosts, []);
      assert.equal(updated.canRollback, true);
      assert.equal(updated.status, 'inactive');
      const registered = (await adapters()).find((item) => item.id === id);
      assert.equal(registered.entryURL, entryURL);
      assert.equal(registered.canOpen, false);
      assert.deepEqual(await pageIDs(), []);
      const text = await confirmation();
      for (const permission of [
        'website.open',
        'timetable.read',
        'timetable.import',
        'ui.pages',
        'plans.create',
      ])
        assert.ok(text.includes(permission) || text.includes(pluginPermissionLabels[permission]));
      assert.equal((await storage()).lastVersion, '1.0.0');
      await app.close();
      app = undefined;
      await launch();
      assert.equal((await plugin()).manifest.version, '2.0.0');
      assert.deepEqual((await plugin()).permissions, ['storage']);
      assert.equal(
        (await adapters()).some((item) => item.id === id),
        true,
      );
      await openSettings();
      await entry().click();
      await card().getByRole('tab', { name: '设置', exact: true }).click();
      await grant('ui.pages');
      assert.deepEqual(await pageIDs(), ['campus']);
      assert.deepEqual((await plugin()).permissions.sort(), ['storage', 'ui.pages']);
      await grant('plans.create');
      assert.deepEqual((await plugin()).permissions.sort(), [
        'plans.create',
        'storage',
        'ui.pages',
      ]);
    },
  );
  await check(
    'Authorized school pages are parsed in the separate runtime and import only after UI confirmation',
    async () => {
      for (const permission of ['website.open', 'timetable.read', 'timetable.import'])
        await grant(permission);
      await card().locator('[data-host="portal.example.edu"]').check();
      await until(plugin, (item) => item.hosts.includes('portal.example.edu'), 'school host grant');
      await idle();
      await schoolFixture();
      await page.locator('[data-toolbar-action=create]').click();
      await page.getByRole('menuitem', { name: '连接教学网站…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '教学网站', exact: true });
      await dialog.getByLabel('网站类型', { exact: true }).selectOption(id);
      await dialog.getByRole('button', { name: '打开登录窗口', exact: true }).click();
      await idle();
      await dialog.getByRole('button', { name: '读取当前课表', exact: true }).click();
      await dialog.locator('.website-result').waitFor();
      assert.ok((await dialog.locator('pre').innerText()).includes('高等数学'));
      assert.deepEqual((await snapshot()).state, original);
      const schoolIsolation = await app.evaluate(async ({ BrowserWindow }) => {
        const school = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().startsWith('https://portal.example.edu/'),
        );
        const preferences = school.webContents.getLastWebPreferences();
        return {
          marker: await school.webContents.executeJavaScript(
            'typeof globalThis.thirdPartyExecuted',
          ),
          sandbox: preferences.sandbox,
          nodeIntegration: preferences.nodeIntegration,
          preload: preferences.preload ?? '',
        };
      });
      assert.deepEqual(schoolIsolation, {
        marker: 'undefined',
        sandbox: true,
        nodeIntegration: false,
        preload: '',
      });
      assert.equal((await storage()).parsedURL, entryURL);
      assert.equal((await storage()).lastVersion, '2.0.0');
      await dialog.getByRole('button', { name: '导入本课表', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      const state = (await snapshot()).state;
      assert.equal(state.timetableTerms[0].meetings[0].title, '高等数学');
      assert.deepEqual(state.materials, original.materials);
      assert.deepEqual(state.tasks, original.tasks);
      assert.deepEqual(state.teachingConnections, original.teachingConnections);
    },
  );
  await check('A different signing key cannot replace the pinned publisher', async () => {
    await nativeDialogs(foreignPackage);
    const rejected = await page.evaluate(async () => {
      try {
        await window.teachshelf.installPlugin();
        return '';
      } catch (error) {
        return String(error);
      }
    });
    assert.ok(rejected);
    assert.equal((await plugin()).manifest.version, '2.0.0');
    assert.equal((await plugin()).publisher.fingerprint, fingerprint);
  });
  await check(
    'External controls remain readable in the minimum dark window with a healthy main renderer',
    async () => {
      await openSettings();
      await openDetails();
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().startsWith('file:') && win.isVisible())
          .setSize(1020, 680),
      );
      await page.evaluate(() => window.teachshelf.saveSettings({ theme: 'dark' }));
      await page.waitForFunction(() => !document.querySelector('.appearance-curtain'));
      await card().scrollIntoViewIfNeeded();
      const dimensions = await page.evaluate(() => {
        const panel = document.querySelector('.settings-workspace');
        return [panel.clientWidth, panel.scrollWidth];
      });
      assert.ok(dimensions[1] <= dimensions[0] + 1);
      assert.match(page.url(), /index\.html$/);
      assert.match(await page.title(), /Teachshell/);
      assert.ok((await page.locator('.app-body').innerText()).length > 100);
      assert.equal(await page.locator('vite-error-overlay').count(), 0);
      assert.deepEqual(errors, []);
      await page.screenshot({
        path: path.join(
          evidence,
          `teachshell-external-dark-${executable ? 'packaged' : 'source'}.png`,
        ),
      });
    },
  );
  await check(
    'Rollback restores the previous signed version and removes its newer website adapter',
    async () => {
      await nativeDialogs(firstPackage);
      await card()
        .getByRole('button', { name: '回滚' + name, exact: true })
        .click();
      await until(plugin, (item) => item?.manifest.version === '1.0.0', 'previous signed version');
      await idle();
      assert.ok((await confirmation()).includes('1.0.0'));
      assert.equal((await plugin()).manifest.apiVersion, 1);
      assert.deepEqual(await pageIDs(), []);
      assert.equal(
        (await adapters()).some((item) => item.id === id),
        false,
      );
      assert.deepEqual((await plugin()).permissions, ['storage']);
      assert.deepEqual((await plugin()).hosts, []);
      assert.equal((await snapshot()).state.timetableTerms.length, 1);
      await card()
        .getByRole('button', { name: '启动' + name, exact: true })
        .click();
      await until(plugin, (item) => item.status === 'active', 'rolled-back runtime activation');
      await idle();
      assert.equal((await storage()).lastVersion, '1.0.0');
    },
  );
  await check(
    'Uninstall retains library files and private storage; reinstallation still needs fresh grants',
    async () => {
      const before = (await snapshot()).state,
        privateBytes = await fs.readFile(storagePath);
      await nativeDialogs(firstPackage);
      await card()
        .getByRole('button', { name: '卸载' + name, exact: true })
        .click();
      await until(plugin, (item) => !item, 'plugin removal');
      await idle();
      assert.equal(await card().count(), 0);
      await page.locator('button[data-plugin-entry="nju-teaching"]').waitFor();
      assert.equal(await entry().count(), 0);
      assert.ok((await confirmation()).includes('保留'));
      assert.equal(
        (await adapters()).some((item) => item.id === id),
        false,
      );
      assert.deepEqual((await snapshot()).state, before);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
      for (const material of original.materials)
        assert.equal(
          await fs.readFile(path.join(library, material.storedPath), 'utf8'),
          material.id === fixture.first ? 'version one' : 'version two',
        );
      await nativeDialogs(foreignPackage);
      const rejected = await page.evaluate(async () => {
        try {
          await window.teachshelf.installPlugin();
          return '';
        } catch (error) {
          return String(error);
        }
      });
      assert.ok(rejected, 'Uninstall must retain the publisher pin');
      await install(secondPackage, '2.0.0');
      assert.equal((await plugin()).enabled, false);
      assert.deepEqual((await plugin()).permissions, []);
      assert.deepEqual((await plugin()).hosts, []);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
      assert.deepEqual((await snapshot()).state, before);
    },
  );
  await check(
    'A tampered installed package is quarantined on restart and can be removed without affecting healthy plugins',
    async () => {
      const before = (await snapshot()).state,
        privateBytes = await fs.readFile(storagePath),
        packagesDirectory = path.join(path.dirname(storagePath), 'packages');
      await app.close();
      app = undefined;
      const registry = JSON.parse(
        await fs.readFile(path.join(packagesDirectory, 'registry.json'), 'utf8'),
      );
      const installedFile = path.join(
        packagesDirectory,
        'objects',
        registry.plugins[id].current + '.teachshell-plugin',
      );
      const tampered = JSON.parse(await fs.readFile(installedFile, 'utf8'));
      tampered.code += '\nthrow new Error("Unsigned tampered code must never execute");';
      await fs.writeFile(installedFile, JSON.stringify(tampered));
      await launch();
      const quarantined = await plugin();
      assert.equal(quarantined.quarantined, true);
      assert.equal(quarantined.status, 'error');
      assert.equal(quarantined.enabled, false);
      assert.equal(
        (await adapters()).some((item) => item.id === id),
        false,
      );
      assert.ok(
        (await plugins())
          .filter((item) => item.source !== 'external')
          .every((item) => item.enabled),
      );
      assert.deepEqual((await snapshot()).state, before);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
      await openSettings();
      await entry().click();
      await card().getByText('包校验失败，已隔离', { exact: true }).waitFor();
      assert.equal(
        await card()
          .getByRole('button', { name: '启用' + id, exact: true })
          .isDisabled(),
        true,
      );
      assert.equal(
        await card()
          .getByRole('button', { name: /^启动|^重试启动|^回滚/ })
          .count(),
        0,
      );
      await nativeDialogs(secondPackage);
      await card()
        .getByRole('button', { name: '卸载' + id, exact: true })
        .click();
      await until(plugin, (item) => !item, 'quarantined package removal');
      await idle();
      assert.equal((await plugins()).length, 2);
      assert.deepEqual((await snapshot()).state, before);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
    },
  );
  await check(
    'Repeated normal quit waits for an in-flight signed installation and restart sees a complete package',
    async () => {
      const before = await snapshot(),
        indexBytes = await fs.readFile(path.join(before.root, 'library.json')),
        privateBytes = await fs.readFile(storagePath),
        packagesDirectory = path.join(path.dirname(storagePath), 'packages'),
        registryPath = path.join(packagesDirectory, 'registry.json'),
        registryBytes = await fs.readFile(registryPath);
      const materialBytes = await Promise.all(
        before.state.materials.map((material) =>
          fs.readFile(path.join(before.root, material.storedPath)),
        ),
      );
      await nativeDialogs(exitPackage);
      await app.evaluate((_electron, registryPath) => {
        const fs = process.getBuiltinModule('node:fs/promises'),
          original = fs.rename;
        let intercepted = false;
        globalThis.externalInstallHeld = false;
        const gate = new Promise((resolve) => {
          globalThis.releaseExternalInstall = () => {
            fs.rename = original;
            resolve();
          };
        });
        fs.rename = async function (from, to, ...rest) {
          if (String(to) === registryPath && !intercepted) {
            intercepted = true;
            globalThis.externalInstallStaged = JSON.parse(await fs.readFile(from, 'utf8'));
            globalThis.externalInstallHeld = true;
            await gate;
          }
          return original.call(this, from, to, ...rest);
        };
      }, registryPath);
      await page.evaluate(() => {
        // The real IPC may lose its renderer when quitting; its main-process work must still settle.
        window.externalPendingInstallation = window.teachshelf.installPlugin().then(
          (result) => ({ result }),
          (error) => ({ error: String(error) }),
        );
      });
      await until(
        () => app.evaluate(() => globalThis.externalInstallHeld),
        Boolean,
        'real registry publication gate',
      );
      const staged = await app.evaluate(() => globalThis.externalInstallStaged);
      assert.equal(staged.plugins[id].highestVersion, '3.0.0');
      assert.ok(staged.plugins[id].current);
      assert.deepEqual(await fs.readFile(registryPath), registryBytes);
      assert.equal(
        (await fs.stat(path.join(packagesDirectory, 'transaction.json'))).isFile(),
        true,
      );
      const running = app,
        applicationProcess = running.process(),
        closed = running.waitForEvent('close'),
        exited = new Promise((resolve) =>
          applicationProcess.once('exit', (code, signal) => resolve({ code, signal })),
        );
      const waiting = await running.evaluate(async ({ app, BrowserWindow }) => {
        globalThis.externalQuitObserved = false;
        globalThis.externalWindowsAfterQuit = 0;
        app.once('will-quit', () => {
          globalThis.externalQuitObserved = true;
        });
        app.on('browser-window-created', () => {
          if (globalThis.externalQuitObserved) globalThis.externalWindowsAfterQuit++;
        });
        app.quit();
        await new Promise((resolve) => setTimeout(resolve, 75));
        const firstQuitWaited = globalThis.externalQuitObserved;
        // A second normal quit request must not bypass the already-running drain.
        app.quit();
        await new Promise((resolve) => setTimeout(resolve, 150));
        return {
          firstQuitWaited,
          quitObserved: globalThis.externalQuitObserved,
          windows: BrowserWindow.getAllWindows().length,
          newWindows: globalThis.externalWindowsAfterQuit,
          gateHeld: globalThis.externalInstallHeld,
        };
      });
      assert.deepEqual(waiting, {
        firstQuitWaited: true,
        quitObserved: true,
        windows: 0,
        newWindows: 0,
        gateHeld: true,
      });
      assert.equal(
        applicationProcess.exitCode,
        null,
        'Normal quit must not exit while publication is held',
      );
      assert.deepEqual(await fs.readFile(registryPath), registryBytes);
      await running
        .evaluate(() => globalThis.releaseExternalInstall())
        .catch((error) => {
          if (!/closed|destroyed/i.test(String(error))) throw error;
        });
      await closed;
      const exit = await exited;
      assert.deepEqual(exit, { code: 0, signal: null });
      app = undefined;
      const installedRegistry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
      assert.equal(installedRegistry.plugins[id].current, staged.plugins[id].current);
      const verified = verifyPluginPackage(
        await fs.readFile(
          path.join(
            packagesDirectory,
            'objects',
            installedRegistry.plugins[id].current + '.teachshell-plugin',
          ),
        ),
      );
      assert.equal(verified.manifest.version, '3.0.0');
      assert.equal(verified.fingerprint, fingerprint);
      await assert.rejects(fs.stat(path.join(packagesDirectory, 'transaction.json')), {
        code: 'ENOENT',
      });
      assert.deepEqual(await fs.readFile(path.join(before.root, 'library.json')), indexBytes);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
      for (const [index, material] of before.state.materials.entries())
        assert.deepEqual(
          await fs.readFile(path.join(before.root, material.storedPath)),
          materialBytes[index],
        );
      await launch();
      const restored = await plugin();
      assert.equal(restored.manifest.version, '3.0.0');
      assert.equal(restored.enabled, false);
      assert.deepEqual(restored.permissions, []);
      assert.equal(restored.status, 'disabled');
      assert.deepEqual((await snapshot()).state, before.state);
      assert.deepEqual(await fs.readFile(storagePath), privateBytes);
      assert.equal(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
        1,
      );
    },
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, `teachshell-external-plugins-${executable ? 'packaged' : 'source'}.json`),
    JSON.stringify(
      { passed: steps.length, steps, errors, executable: executable ?? 'source' },
      null,
      2,
    ),
  );
} finally {
  if (app) {
    await app.evaluate(() => globalThis.releaseExternalInstall?.()).catch(() => {});
    await app.close();
  }
  await fs.rm(root, { recursive: true, force: true });
}
