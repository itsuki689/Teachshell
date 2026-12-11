import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Repository } from '../electron/services/storage/repository.ts';
import { PluginHost } from '../electron/services/plugins/host.ts';
import { validatePluginManifest } from '../plugin-sdk/index.ts';
import flashcards from '../plugin-sdk/examples/flashcards/manifest.json' with { type: 'json' };
import type { BrowserWindow } from 'electron';
import type { ExternalPluginRuntime } from '../electron/services/plugins/external-runtime.ts';
import type { InstalledPluginPackage } from '../electron/services/plugins/packages.ts';
import type { PluginPageChoice } from '../shared/plugin-pages.ts';

test('showing the same plugin page again requires fresh confirmation before a plan can be committed', async (t) => {
  // The Node test drives the production host boundary after the renderer's gesture check.
  // Electron E2E covers that check and the actual native window.
  const electron = 'data:text/javascript,export const dialog = {}, ipcMain = {};';
  const hook = registerHooks({
    resolve(id, context, next) {
      return id === 'electron' ? { url: electron, shortCircuit: true } : next(id, context);
    },
  });
  t.after(() => hook.deregister());
  const { dialog, ipcMain } = await import(electron);
  const { createIPCContext } = await import('../electron/main/ipc/context.ts');
  const { registerPluginPageIPC } = await import('../electron/main/ipc/plugin-pages.ts');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plan-confirm-'));
  const repo = await Repository.open(path.join(dir, 'library'), { create: true });
  const manifest = validatePluginManifest(flashcards);
  const host = await PluginHost.open({
    directory: path.join(dir, 'plugins'),
    workspaceID: repo.workspaceID,
    definitions: [{ manifest }],
  });
  t.after(async () => {
    await host.close();
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await host.setPolicy(manifest.id, {
    enabled: true,
    permissions: ['ui.pages', 'plans.create'],
    hosts: [],
  });
  const frame = { url: 'file:///app/index.html' };
  const sender = Object.assign(new EventEmitter(), {
    id: 1,
    mainFrame: frame,
    getZoomFactor: () => 1,
  });
  let visible = true;
  const window = Object.assign(new EventEmitter(), {
    webContents: sender,
    isVisible: () => visible,
    isDestroyed: () => false,
    isMinimized: () => false,
    getContentSize: () => [800, 600],
  });
  type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
  const handlers = new Map<string, Handler>();
  ipcMain.handle = (key: string, fn: Handler) => handlers.set(key, fn);
  const invoke = (name: string, ...args: unknown[]) =>
    handlers.get('teachshelf:' + name)!({ sender, senderFrame: frame }, ...args);
  const ipc = createIPCContext(window as unknown as BrowserWindow, frame.url, {
    getRepository: () => repo,
    isUnavailable: () => false,
  });
  let createPlan!: (raw: unknown) => Promise<boolean>;
  const runtime = {
    createPage(_id: string, _signal: AbortSignal, _appearance: unknown, create: typeof createPlan) {
      createPlan = create;
      return { start() {}, place() {}, close() {} };
    },
  };
  const pkg = { manifest, digest: '0'.repeat(64) };
  registerPluginPageIPC(ipc, () => ({
    host,
    packages: new Map([[manifest.id, pkg as InstalledPluginPackage]]),
    runtimes: new Map([[manifest.id, runtime as unknown as ExternalPluginRuntime]]),
  }));
  const [{ pluginID, packageDigest, pageID, sessionVersion }] = (await invoke(
    'listPluginPages',
  )) as PluginPageChoice[];
  const bounds = { x: 0, y: 0, width: 400, height: 300 },
    instanceID = randomUUID();
  await invoke('openPluginPage', {
    instanceID,
    workspaceID: repo.workspaceID,
    pluginID,
    packageDigest,
    pageID,
    sessionVersion,
    bounds,
    appearance: {
      colorScheme: 'light',
      reducedMotion: false,
      background: '#ffffff',
      surface: '#eeeeee',
      text: '#000000',
      accent: '#333333',
    },
  });
  const file = path.join(repo.root, 'library.json');
  const before = await fs.readFile(file, 'utf8');
  for (const reason of ['overlay', 'hidden-on-blur', 'hide', 'minimize']) {
    const question = Promise.withResolvers<AbortSignal>();
    const lateAnswer = Promise.withResolvers<{ response: number }>();
    dialog.showMessageBox = (_window: unknown, options: { signal: AbortSignal }) => {
      question.resolve(options.signal);
      return lateAnswer.promise;
    };
    const stale = createPlan({ title: '过期的确认' });
    const signal = await question.promise;
    window.emit('blur');
    assert.equal(signal.aborted, false, 'A dialog taking focus alone must not cancel the request');
    if (reason === 'overlay') {
      await invoke('updatePluginPage', instanceID, null, undefined);
      await invoke('updatePluginPage', instanceID, bounds, undefined);
    } else {
      // Test both event orders, including a native event before isVisible() changes.
      visible = reason !== 'hidden-on-blur';
      window.emit(reason === 'hidden-on-blur' ? 'blur' : reason);
      visible = true;
      window.emit(reason === 'minimize' ? 'restore' : 'show');
    }
    assert.equal(signal.aborted, true, reason);
    lateAnswer.resolve({ response: 1 });
    await assert.rejects(stale, /插件页面已隐藏或关闭/);
    assert.deepEqual(repo.state.tasks, []);
    assert.equal(await fs.readFile(file, 'utf8'), before);
  }

  const freshDialog = t.mock.fn(async (_window: unknown, options: { signal: AbortSignal }) => {
    assert.equal(options.signal.aborted, false);
    return { response: 1 };
  });
  dialog.showMessageBox = freshDialog;
  assert.equal(await createPlan({ title: '新确认的计划' }), true);
  assert.equal(freshDialog.mock.callCount(), 1);
  assert.deepEqual(
    JSON.parse(await fs.readFile(file, 'utf8')).tasks.map((plan: { title: string }) => plan.title),
    ['新确认的计划'],
  );
  await invoke('closePluginPage', instanceID);
});
