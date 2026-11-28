/** Production browser with a test-only second school; no real school or user profile access. */
import { _electron } from 'playwright';
import electron from 'electron';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-adapters-'));
const scripts = path.join(root, 'scripts');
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
        import { app, BrowserWindow } from 'electron';
        import { WebsiteBrowser } from './electron/services/website/browser.ts';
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
          globalThis.reader = new WebsiteBrowser(${JSON.stringify(scripts)}, 'workspace-a', {}, registry);
          globalThis.other = new WebsiteBrowser(${JSON.stringify(scripts)}, 'workspace-b', {}, registry);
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
  const observed = await app.evaluate(async ({ session, BrowserWindow }, schedule) => {
    const reader = globalThis.reader,
      other = globalThis.other,
      id = 'example-timetable';
    const isolated = session.fromPartition(reader.partition(id));
    await isolated.protocol.handle(
      'https',
      () =>
        new Response(
          '<!doctype html><title>测试学校</title><script type="application/json" id="schedule">' +
            JSON.stringify(schedule) +
            '</script><h1>课表夹具</h1>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    );
    await isolated.cookies.set({
      url: 'https://portal.example.edu',
      name: 'fixture',
      value: 'workspace-a',
      secure: true,
    });
    await reader.open('https://portal.example.edu/timetable', id);
    const result = await reader.inspect(id);
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().startsWith('https:'),
    );
    const prefs = win.webContents.getLastWebPreferences();
    const before = BrowserWindow.getAllWindows().length;
    const errors = [];
    for (const [url, selector] of [
      ['https://portal.example.edu/timetable', 'timetable'],
      ['https://ehallapp.nju.edu.cn/', id],
      ['https://portal.example.edu/timetable', 'unregistered-school'],
    ]) {
      try {
        await reader.open(url, selector);
        errors.push('');
      } catch (error) {
        errors.push(String(error));
      }
    }
    return {
      result,
      errors,
      extraWindows: BrowserWindow.getAllWindows().length - before,
      otherWorkspaceCookies: await session.fromPartition(other.partition(id)).cookies.get({}),
      njuCookies: await session.fromPartition(reader.partition('timetable')).cookies.get({}),
      isolation: {
        sandbox: prefs.sandbox,
        nodeIntegration: prefs.nodeIntegration,
        contextIsolation: prefs.contextIsolation,
        preload: prefs.preload ?? '',
      },
      localAPI: await win.webContents.executeJavaScript('typeof window.teachshelf'),
    };
  }, schedule);
  assert.equal(observed.result.adapterID, 'example-timetable');
  assert.deepEqual(observed.result.data, schedule);
  assert.equal(observed.extraWindows, 0);
  assert.ok(observed.errors.every(Boolean));
  assert.deepEqual(observed.otherWorkspaceCookies, []);
  assert.deepEqual(observed.njuCookies, []);
  assert.deepEqual(observed.isolation, {
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    preload: '',
  });
  assert.equal(observed.localAPI, 'undefined');
  const cleaned = await app.evaluate(async ({ session }) => {
    const partition = globalThis.reader.partition('example-timetable');
    await Promise.all([globalThis.reader.close(), globalThis.other.close()]);
    return session.fromPartition(partition).cookies.get({});
  });
  assert.deepEqual(cleaned, []);
  console.log(
    'PASS second adapter dispatch, parser output, domain gates, per-school/workspace isolation, cleanup',
  );
} finally {
  if (app) await app.close();
  await fs.rm(root, { recursive: true, force: true });
}
