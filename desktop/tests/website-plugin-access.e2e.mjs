/** Offline Chromium permission/lifecycle coverage; credentials are synthetic and stay in memory. */
import { _electron } from 'playwright';
import electron from 'electron';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plugin-access-'));
const scripts = path.join(root, 'scripts');
const preferences = path.join(root, 'sessions', 'plugin-access.preferences.json');
let app;
try {
  await fs.cp(path.join(desktop, 'electron/services/website/scripts'), scripts, {
    recursive: true,
  });
  await fs.writeFile(
    path.join(scripts, 'example.js'),
    `(() => encodeURIComponent(document.querySelector('#schedule').textContent))();`,
  );
  await build({
    stdin: {
      resolveDir: desktop,
      contents: `
        import { app, BrowserWindow, session } from 'electron';
        import fs from 'node:fs/promises';
        import { WebsiteBrowser } from './electron/services/website/browser.ts';
        import { LoginStorage } from './electron/services/website/login-storage.ts';
        import { WebsiteAdapterRegistry } from './electron/services/website/adapters/registry.ts';
        import { websiteAdapters } from './electron/services/website/adapters/index.ts';
        app.setPath('userData', ${JSON.stringify(path.join(root, 'profile'))});
        app.whenReady().then(async () => {
          const registry = new WebsiteAdapterRegistry([...websiteAdapters.all(), {
            id: 'example-timetable', kind: 'timetable', name: '测试学校',
            entryURL: 'https://portal.example.edu/timetable',
            allowedHosts: ['portal.example.edu', 'login.example.edu'], parser: 'example.js',
            description: '仅用于离线验收', notice: '测试夹具'
          }]);
          globalThis.fixtures = { reads: 0, writes: 0, removes: 0, data: undefined };
          // Keep real preference files, cancellation and production storage construction.
          // Replace only secret I/O so this fixture cannot access the user's keychain.
          const loadEnabled = LoginStorage.prototype.loadEnabled;
          LoginStorage.prototype.loadEnabled = async function () {
            globalThis.fixtures.loadStarted?.();
            if (globalThis.fixtures.loadGate) await globalThis.fixtures.loadGate;
            return loadEnabled.call(this);
          };
          LoginStorage.prototype.read = async function () {
            globalThis.fixtures.reads++;
            globalThis.fixtures.readStarted?.();
            if (globalThis.fixtures.readGate) await globalThis.fixtures.readGate;
            return globalThis.fixtures.data;
          };
          LoginStorage.prototype.write = async function (value, _interactive, valid) {
            if (valid()) { globalThis.fixtures.writes++; globalThis.fixtures.data = value; }
          };
          LoginStorage.prototype.remove = async function () {
            globalThis.fixtures.removes++; globalThis.fixtures.data = undefined;
          };
          globalThis.nodeFs = fs;
          globalThis.policies = new Map(registry.all().map((adapter) => [adapter.id, {
            enabled: adapter.id !== 'nju-teaching',
            permissions: new Set(['website.open', 'timetable.read']),
            hosts: new Set(adapter.allowedHosts)
          }]));
          globalThis.checks = [];
          globalThis.downloadCounts = () => Object.fromEntries(registry.all().map((adapter) => [
            adapter.id,
            session.fromPartition(registry.partition('plugin-access', adapter.id)).listenerCount('will-download')
          ]));
          globalThis.downloadBaseline = globalThis.downloadCounts();
          globalThis.reader = new WebsiteBrowser(${JSON.stringify(scripts)}, 'plugin-access', {
            sessionRoot: ${JSON.stringify(path.join(root, 'sessions'))}
          }, registry, {
            check(id, permission, url) {
              globalThis.checks.push({ id, permission, url });
              if (globalThis.hostFrozen) throw new Error('宿主正在关闭');
              const policy = globalThis.policies.get(id);
              if (!policy?.enabled) throw new Error('插件已停用');
              if (!policy.permissions.has(permission)) throw new Error('权限未授予：' + permission);
              if (url && !policy.hosts.has(new URL(url).hostname)) throw new Error('网页域名未授权');
            }
          });
          globalThis.waitUntil = async (predicate) => {
            for (let attempt = 0; attempt < 200; attempt++) {
              if (predicate()) return;
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
            throw new Error('Fixture condition did not complete');
          };
          const host = new BrowserWindow({ show: false });
          await host.loadURL('about:blank');
        });`,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: path.join(root, 'main.cjs'),
  });
  app = await _electron.launch({
    executablePath: electron,
    args: [path.join(root, 'main.cjs')],
    cwd: desktop,
  });
  await app.firstWindow();
  const schedule = JSON.parse(
    await fs.readFile(path.join(desktop, 'tests/fixtures/other-school-timetable.json'), 'utf8'),
  );
  const initial = await app.evaluate(async ({ session, BrowserWindow }, schedule) => {
    const reader = globalThis.reader;
    globalThis.hits = [];
    for (const selector of ['example-timetable', 'timetable', 'teaching']) {
      await session
        .fromPartition(reader.partition(selector))
        .protocol.handle('https', (request) => {
          const url = new URL(request.url);
          globalThis.hits.push(url.href);
          if (url.pathname === '/redirect')
            return Response.redirect('https://login.example.edu/denied-redirect', 302);
          return new Response(
            '<!doctype html><title>Offline fixture</title>' +
              '<script type="application/json" id="schedule">' +
              JSON.stringify(schedule) +
              '</script>' +
              '<a id="navigate" href="https://login.example.edu/denied-link">Navigate</a>' +
              '<nav class="usermenu"><a href="https://selearning.nju.edu.cn/user/profile.php?id=99">Synthetic account</a></nav>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        });
    }
    const errors = [];
    for (const run of [
      () => reader.prepareLogin(),
      () => reader.retryLogin(),
      () => reader.setRememberLogin(true),
    ]) {
      try {
        await run();
        errors.push('');
      } catch (error) {
        errors.push(String(error));
      }
    }
    await reader.open('https://portal.example.edu/timetable', 'example-timetable');
    globalThis.exampleWindow = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().startsWith('https://portal.example.edu'),
    );
    const result = await reader.inspect('example-timetable');
    globalThis.policies.get('example-timetable').permissions.delete('timetable.read');
    let denied = '';
    try {
      await reader.inspect('example-timetable');
    } catch (error) {
      denied = String(error);
    }
    globalThis.policies.get('example-timetable').permissions.add('timetable.read');
    return {
      errors,
      denied,
      result,
      reads: globalThis.fixtures.reads,
      loginCreated: !!reader.login,
    };
  }, schedule);
  assert.ok(initial.errors.every((error) => /停用/.test(error)));
  assert.match(initial.denied, /timetable.read/);
  assert.deepEqual(initial.result.data, schedule);
  assert.equal(initial.reads, 0);
  assert.equal(
    initial.loginCreated,
    false,
    'Opening another school must not initialize teaching login',
  );
  await assert.rejects(fs.stat(preferences), { code: 'ENOENT' });

  const navigations = await app.evaluate(async () => {
    const reader = globalThis.reader,
      win = globalThis.exampleWindow;
    globalThis.policies.get('example-timetable').hosts.delete('login.example.edu');
    const navigated = new Promise((resolve) =>
      win.webContents.once('will-navigate', (_event, url) => resolve(url)),
    );
    await win.webContents.executeJavaScript("document.querySelector('#navigate').click()");
    await navigated;
    const afterLink = win.webContents.getURL();
    const checkCount = globalThis.checks.length;
    await win.webContents.executeJavaScript(
      "window.open('https://login.example.edu/denied-popup'); void 0",
    );
    await globalThis.waitUntil(() =>
      globalThis.checks.slice(checkCount).some((check) => check.url?.endsWith('/denied-popup')),
    );
    let redirectError = '';
    try {
      await reader.open('https://portal.example.edu/redirect', 'example-timetable');
    } catch (error) {
      redirectError = String(error);
    }
    return { afterLink, redirectError, hits: globalThis.hits, checks: globalThis.checks };
  });
  assert.equal(navigations.afterLink, 'https://portal.example.edu/timetable');
  assert.ok(navigations.redirectError);
  assert.ok(navigations.checks.some((check) => check.url?.endsWith('/denied-redirect')));
  assert.ok(navigations.hits.every((url) => !url.startsWith('https://login.example.edu/')));

  const lateRead = await app.evaluate(async ({ session }) => {
    const reader = globalThis.reader,
      id = 'example-timetable';
    await reader.open('https://portal.example.edu/timetable', id);
    const jar = session.fromPartition(reader.partition(id)).cookies;
    const otherJar = session.fromPartition(reader.partition('timetable')).cookies;
    await jar.set({
      url: 'https://portal.example.edu',
      name: 'fixture',
      value: 'remove',
      secure: true,
    });
    await otherJar.set({
      url: 'https://ehallapp.nju.edu.cn',
      name: 'fixture',
      value: 'keep',
      secure: true,
    });
    const readFile = globalThis.nodeFs.readFile;
    let release, entered;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      entered = resolve;
    });
    globalThis.nodeFs.readFile = async (filename, ...args) => {
      if (String(filename).replaceAll('\\', '/').endsWith('/example.js')) {
        entered();
        await gate;
      }
      return readFile(filename, ...args);
    };
    const pending = reader.inspect(id).then(
      () => '',
      (error) => String(error),
    );
    await started;
    globalThis.policies.get(id).enabled = false;
    const oldWindow = globalThis.exampleWindow;
    const stopping = reader.deactivateAdapter(id);
    const destroyedImmediately = oldWindow.isDestroyed();
    await stopping;
    globalThis.policies.get(id).enabled = true;
    await reader.open('https://portal.example.edu/timetable', id);
    release();
    const error = await pending;
    globalThis.nodeFs.readFile = readFile;
    return {
      error,
      destroyedImmediately,
      oldCookies: await jar.get({}),
      otherCookies: await otherJar.get({}),
      current: await reader.inspect(id),
    };
  });
  assert.match(lateRead.error, /失效/);
  assert.equal(lateRead.destroyedImmediately, true);
  assert.deepEqual(lateRead.oldCookies, []);
  assert.equal(lateRead.otherCookies[0]?.value, 'keep');
  assert.deepEqual(lateRead.current.data, schedule);

  const initialization = await app.evaluate(async ({ session }) => {
    const reader = globalThis.reader,
      fixtures = globalThis.fixtures;
    globalThis.policies.get('nju-teaching').enabled = true;
    let release;
    fixtures.loadGate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      fixtures.loadStarted = resolve;
    });
    const preparing = reader.prepareLogin().then(
      () => '',
      (error) => String(error),
    );
    await started;
    const stopping = reader.deactivateAdapter('teaching');
    release();
    await stopping;
    const error = await preparing;
    fixtures.loadGate = fixtures.loadStarted = undefined;
    return {
      error,
      loginCreated: !!reader.login,
      reads: fixtures.reads,
      cookies: await session.fromPartition(reader.partition('teaching')).cookies.get({}),
    };
  });
  assert.match(initialization.error, /失效|暂停/);
  assert.equal(initialization.loginCreated, false);
  assert.equal(initialization.reads, 0);
  assert.deepEqual(initialization.cookies, []);

  await app.evaluate(async () => {
    const reader = globalThis.reader;
    await reader.prepareLogin();
    await reader.setRememberLogin(true);
    globalThis.fixtures.data = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      cookies: [
        {
          name: 'MoodleSession',
          value: 'synthetic-restored',
          domain: 'selearning.nju.edu.cn',
          path: '/',
          httpOnly: true,
        },
      ],
    });
    await reader.deactivateAdapter('teaching');
  });
  const persisted = await fs.readFile(preferences, 'utf8');
  assert.equal(JSON.parse(persisted).enabled, true);
  const restoration = await app.evaluate(async ({ session }) => {
    const reader = globalThis.reader,
      fixtures = globalThis.fixtures;
    let release;
    fixtures.readGate = new Promise((resolve) => {
      release = resolve;
    });
    const started = new Promise((resolve) => {
      fixtures.readStarted = resolve;
    });
    const preparing = reader.prepareLogin().then(
      () => '',
      (error) => String(error),
    );
    await started;
    const oldStorage = reader.storage;
    globalThis.policies.get('nju-teaching').enabled = false;
    const stopping = reader.deactivateAdapter('teaching');
    release();
    await stopping;
    const error = await preparing;
    fixtures.readGate = fixtures.readStarted = undefined;
    const jar = session.fromPartition(reader.partition('teaching')).cookies;
    const stoppedCookies = await jar.get({});
    const stopped = reader.loginStatus();
    globalThis.policies.get('nju-teaching').enabled = true;
    const restarted = await reader.prepareLogin();
    return {
      error,
      stoppedCookies,
      stopped,
      restarted,
      freshStorage: oldStorage !== reader.storage,
      cookies: await jar.get({}),
      removes: fixtures.removes,
      data: fixtures.data,
    };
  });
  assert.match(restoration.error, /失效|暂停|停用/);
  assert.deepEqual(restoration.stoppedCookies, []);
  assert.equal(restoration.stopped.enabled, true);
  assert.match(restoration.stopped.status, /暂停/);
  assert.equal(restoration.restarted.enabled, true);
  assert.equal(restoration.restarted.canProbe, true);
  assert.equal(restoration.freshStorage, true);
  assert.equal(restoration.cookies[0]?.value, 'synthetic-restored');
  assert.equal(restoration.removes, 0);
  assert.equal(await fs.readFile(preferences, 'utf8'), persisted);

  const shutdown = await app.evaluate(async ({ session }) => {
    const reader = globalThis.reader,
      fixtures = globalThis.fixtures;
    await reader.open('https://selearning.nju.edu.cn/course/view.php?id=17', 'teaching');
    await globalThis.waitUntil(() => reader.loginStatus().loginState === 'signedIn');
    globalThis.hostFrozen = true;
    const jar = session.fromPartition(reader.partition('teaching')).cookies;
    await jar.set({
      url: 'https://selearning.nju.edu.cn',
      domain: 'selearning.nju.edu.cn',
      path: '/',
      name: 'MoodleSession',
      value: 'synthetic-rotated',
      httpOnly: true,
      secure: true,
    });
    // Deliver a changed event while the actual Chromium snapshot is in flight.
    // This deterministically reproduces an event arriving after cookies.set resolves.
    const getCookies = jar.get;
    let delayedChange = false;
    jar.get = async function (...args) {
      const cookies = await getCookies.apply(this, args);
      if (!delayedChange) {
        delayedChange = true;
        jar.emit('changed', {}, cookies[0], 'explicit', false);
      }
      return cookies;
    };
    await Promise.all([reader.flushLogin(), reader.flushLogin()]);
    jar.get = getCookies;
    const saved = fixtures.data;
    globalThis.hostFrozen = false;
    const writes = fixtures.writes;
    await reader.deactivateAdapter('teaching');
    await reader.flushLogin();
    const status = reader.loginStatus();
    const writesAfterDeactivate = fixtures.writes;
    const otherCookies = await session.fromPartition(reader.partition('timetable')).cookies.get({});
    // A failed adapter cleanup must not skip other adapters or leave this browser's
    // cookie listener attached to a reusable Electron Session.
    const listenersBefore = jar.listenerCount('changed');
    const downloadsBefore = globalThis.downloadCounts();
    const failingSession = session.fromPartition(reader.partition('example-timetable'));
    const foreignDownloadHandler = () => {};
    failingSession.on('will-download', foreignDownloadHandler);
    const clear = failingSession.clearStorageData;
    failingSession.clearStorageData = async () => {
      throw new Error('Synthetic cleanup failure');
    };
    let closeError = '';
    try {
      await reader.close();
    } catch (error) {
      closeError = String(error);
    }
    failingSession.clearStorageData = clear;
    const listenersAfter = jar.listenerCount('changed');
    const downloadsAfter = globalThis.downloadCounts();
    const foreignHandlerPreserved = failingSession
      .listeners('will-download')
      .includes(foreignDownloadHandler);
    failingSession.removeListener('will-download', foreignDownloadHandler);
    const errors = [];
    for (const action of [
      () => reader.open('https://portal.example.edu/timetable', 'example-timetable'),
      () => reader.inspect('example-timetable'),
      () => reader.prepareLogin(),
      () => reader.setRememberLogin(false),
    ]) {
      try {
        await action();
        errors.push('');
      } catch (error) {
        errors.push(String(error));
      }
    }
    return {
      saved,
      writes,
      writesAfterDeactivate,
      status,
      otherCookies,
      errors,
      removes: fixtures.removes,
      cookies: await session.fromPartition(reader.partition('teaching')).cookies.get({}),
      delayedChange,
      closeError,
      listenersBefore,
      listenersAfter,
      downloadsBefore,
      downloadsAfter,
      downloadBaseline: globalThis.downloadBaseline,
      foreignHandlerPreserved,
      cleanedOtherCookies: await session
        .fromPartition(reader.partition('timetable'))
        .cookies.get({}),
    };
  });
  assert.equal(JSON.parse(shutdown.saved).cookies[0]?.value, 'synthetic-rotated');
  assert.equal(shutdown.delayedChange, true);
  assert.match(shutdown.closeError, /Synthetic cleanup failure/);
  assert.equal(shutdown.listenersAfter, shutdown.listenersBefore - 1);
  for (const [id, count] of Object.entries(shutdown.downloadBaseline)) {
    assert.equal(
      shutdown.downloadsBefore[id],
      count + (id === 'nju-undergraduate-timetable' ? 0 : 1),
      'Opening and reactivating must register only one download handler per browser and adapter',
    );
    assert.equal(
      shutdown.downloadsAfter[id],
      count + (id === 'example-timetable' ? 1 : 0),
      "Close must remove only this browser's download handlers, including on cleanup failure",
    );
  }
  assert.equal(shutdown.foreignHandlerPreserved, true);
  assert.deepEqual(shutdown.cleanedOtherCookies, []);
  assert.equal(shutdown.writesAfterDeactivate, shutdown.writes);
  assert.equal(shutdown.status.enabled, true);
  assert.equal(shutdown.otherCookies[0]?.value, 'keep');
  assert.ok(shutdown.errors.every((error) => /关闭/.test(error)));
  assert.equal(shutdown.removes, 0);
  assert.deepEqual(shutdown.cookies, []);
  assert.equal(await fs.readFile(preferences, 'utf8'), persisted);
  console.log(
    'PASS live webpage/read/host permissions, native navigation, stale reads, login init/restore cancellation, reactivation, credential preservation, shutdown flush',
  );
} finally {
  if (app) {
    await app.evaluate(() => globalThis.reader.close()).catch(() => {});
    await app.close();
  }
  await fs.rm(root, { recursive: true, force: true });
}
