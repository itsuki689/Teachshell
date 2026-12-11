import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  webContents,
  WebContentsView,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { setImmediate } from 'node:timers/promises';
import type { PluginContext } from '../../../plugin-sdk/index.ts';
import type { JsonValue } from '../../../shared/plugins.ts';
import type { ExternalActionInput } from '../../../plugin-sdk/external.ts';
import { actionResultText } from '../../../shared/plugin-actions.ts';
import type { PluginPageAppearance } from '../../../shared/plugin-pages.ts';

interface PageOptions {
  id: string;
  appearance: PluginPageAppearance;
  createPlan(input: unknown): Promise<boolean>;
}
export interface PluginPageInstance {
  start(): Promise<void>;
  place(window: BrowserWindow, bounds: Electron.Rectangle | null): void;
  setAppearance(appearance: PluginPageAppearance): void;
  focus(): void;
  close(): Promise<void>;
}
export interface ExternalPluginRuntimeOptions {
  id: string;
  code: string;
  preloadPath: string;
  onFailure?: (error: Error) => void;
  timeoutMs?: number;
}
export interface ExternalTimetableInput {
  html: string;
  url: string;
}
interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
interface RuntimeSession {
  win?: BrowserWindow;
  view?: WebContentsView;
  parent?: BrowserWindow;
  contents: WebContents;
  isolated: Electron.Session;
  proxy: Server;
  context: PluginContext;
  token: string;
  documentURL: string;
  control: string;
  events: string;
  storage: string;
  ready: Promise<void>;
  readyResolve(): void;
  readyReject(error: Error): void;
  receive: (event: Electron.IpcMainEvent, ...args: unknown[]) => void;
  abort(): void;
  download: (event: Electron.Event) => void;
  pending: Map<number, Pending>;
  nextID: number;
  storagePending: number;
  storageCalls: number;
  rateStarted: number;
  rateCalls: number;
  eventRateStarted: number;
  eventRateCalls: number;
  lastPong: number;
  heartbeat?: ReturnType<typeof setInterval>;
  activation?: Promise<void>;
  cleanup?: Promise<void>;
  closing?: Promise<void>;
  activated: boolean;
  stopping: boolean;
  destroyed: boolean;
  failure?: Error;
}
const maxData = 2 * 1024 * 1024;
const maxStorage = 64 * 1024;
const error = (value: unknown) =>
  new Error((value instanceof Error ? value.message : String(value)).slice(0, 512));
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function json(value: unknown, maximum: number) {
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded) > maximum)
    throw new Error('插件数据超过配额');
  return encoded;
}
function clearSessionHandlers(session: Electron.Session, download: RuntimeSession['download']) {
  session.protocol.unhandle('https');
  session.removeListener('will-download', download);
  session.webRequest.onBeforeRequest(null);
  session.setPermissionRequestHandler(null);
  session.setPermissionCheckHandler(null);
  session.setDevicePermissionHandler(null);
  session.setDisplayMediaRequestHandler(null);
}
/** Untrusted source is only passed to a dedicated, sandboxed Chromium renderer. */
export class ExternalPluginRuntime {
  private readonly options: ExternalPluginRuntimeOptions;
  private current?: RuntimeSession;
  private readonly page?: PageOptions;
  constructor(options: ExternalPluginRuntimeOptions, page?: PageOptions) {
    this.page = page;
    if (
      !/^[a-z][a-z0-9-]{1,79}$/.test(options.id) ||
      typeof options.code !== 'string' ||
      Buffer.byteLength(options.code) > 512 * 1024 ||
      !path.isAbsolute(options.preloadPath)
    )
      throw new Error('外部插件运行配置无效');
    if (
      options.timeoutMs !== undefined &&
      (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 100 || options.timeoutMs > 10000)
    )
      throw new Error('外部插件超时设置无效');
    this.options = { ...options };
  }
  async activate(context: PluginContext): Promise<void> {
    if (context.signal.aborted) throw new Error('插件操作已失效');
    if (this.current) {
      if (this.current.context === context && !this.current.stopping)
        return this.current.activation;
      if (!this.current.stopping) throw new Error('插件已有活动会话');
      await (this.current.closing ?? this.current.cleanup);
    }
    if (context.signal.aborted) throw new Error('插件操作已失效');
    const token = randomBytes(32).toString('hex'),
      nonce = randomBytes(32).toString('hex');
    const csp =
      (this.page ? 'sandbox allow-scripts allow-forms' : 'sandbox allow-scripts') +
      "; default-src 'none'; script-src 'nonce-" +
      nonce +
      "'; script-src-attr 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; style-src " +
      (this.page ? "'unsafe-inline'" : "'none'") +
      "; object-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
    const html =
      '<!doctype html><meta charset="utf-8"><title>Teachshell plugin sandbox</title><body></body>';
    // A response-header sandbox also constrains child realms and scripted print.
    // Keep this public document address independent from the private IPC token.
    const documentURL = 'https://' + randomBytes(24).toString('hex') + '.invalid/runtime';
    const isolated = session.fromPartition('teachshell-plugin-' + token, { cache: false });
    // WebRTC does not consistently pass through URL request interception. A private
    // reject-only proxy plus the non-proxied-UDP policy closes that separate path.
    const proxy = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      proxy.once('error', reject);
      proxy.listen(0, '127.0.0.1', () => {
        proxy.removeListener('error', reject);
        resolve();
      });
    });
    proxy.on('error', () => {});
    let harnessRegistered = false;
    try {
      const address = proxy.address();
      if (!address || typeof address === 'string') throw new Error('插件拒绝代理无法启动');
      await isolated.setProxy({
        mode: 'fixed_servers',
        proxyRules: 'http://127.0.0.1:' + address.port,
        proxyBypassRules: '<-loopback>',
      });
      isolated.enableNetworkEmulation({ offline: true });
      isolated.protocol.handle('https', (request) => {
        if (request.url !== documentURL || request.method !== 'GET')
          return new Response(null, { status: 403 });
        return new Response(html, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': csp,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      });
      harnessRegistered = true;
      if (context.signal.aborted) throw new Error('插件操作已失效');
    } catch (cause) {
      if (harnessRegistered) isolated.protocol.unhandle('https');
      proxy.close();
      throw cause;
    }
    const download = (event: Electron.Event) => event.preventDefault();
    let win: BrowserWindow | undefined;
    let view: WebContentsView | undefined;
    let contents: WebContents;
    try {
      isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      isolated.setPermissionCheckHandler(() => false);
      isolated.setDevicePermissionHandler(() => false);
      isolated.setDisplayMediaRequestHandler((_request, callback) => callback(null));
      isolated.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) =>
        callback({ cancel: details.url !== documentURL }),
      );
      isolated.on('will-download', download);
      const webPreferences: WebPreferences = {
        session: isolated,
        preload: this.options.preloadPath,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        contextIsolation: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        devTools: false,
        spellcheck: false,
        webgl: false,
        images: false,
        backgroundThrottling: false,
        safeDialogs: true,
        disableDialogs: true,
        v8CacheOptions: 'none',
        autoplayPolicy: 'document-user-activation-required',
        additionalArguments: [
          '--teachshell-plugin-token=' + token,
          '--teachshell-plugin-nonce=' + nonce,
          ...(this.page ? ['--teachshell-plugin-page'] : []),
        ],
      };
      if (this.page) {
        view = new WebContentsView({ webPreferences });
        view.setVisible(false);
        contents = view.webContents;
      } else {
        win = new BrowserWindow({
          show: false,
          width: 320,
          height: 240,
          skipTaskbar: true,
          focusable: false,
          fullscreenable: false,
          minimizable: false,
          maximizable: false,
          webPreferences,
        });
        win.setMenu(null);
        contents = win.webContents;
      }
      contents.setAudioMuted(true);
      contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    } catch (cause) {
      if (win && !win.isDestroyed()) win.destroy();
      else if (view && !view.webContents.isDestroyed())
        view.webContents.close({ waitForBeforeUnload: false });
      clearSessionHandlers(isolated, download);
      proxy.close();
      throw cause;
    }
    let readyResolve!: () => void, readyReject!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    void ready.catch(() => {});
    const state: RuntimeSession = {
      win,
      view,
      contents,
      isolated,
      proxy,
      context,
      token,
      documentURL,
      control: 'teachshell:plugin-control:' + token,
      events: 'teachshell:plugin-events:' + token,
      storage: 'teachshell:plugin-storage:' + token,
      ready,
      readyResolve,
      readyReject,
      download,
      receive: (event, ...args) => this.receive(state, event, args),
      abort: () => {
        if (this.current === state) void this.deactivate().catch(() => {});
      },
      pending: new Map(),
      nextID: 0,
      storagePending: 0,
      storageCalls: 0,
      rateStarted: Date.now(),
      rateCalls: 0,
      eventRateStarted: Date.now(),
      eventRateCalls: 0,
      lastPong: Date.now(),
      activated: false,
      stopping: false,
      destroyed: false,
    };
    this.current = state;
    ipcMain.on(state.events, state.receive);
    ipcMain.handle(state.storage, (event, ...args: unknown[]) => this.storage(state, event, args));
    if (this.page) {
      const create = this.page.createPlan;
      ipcMain.handle('teachshell:plugin-page-plan:' + token, async (event, ...args: unknown[]) => {
        try {
          this.sender(state, event, args);
          this.assertCurrent(state);
          if (
            !state.view?.getVisible() ||
            !state.parent?.isVisible() ||
            !state.contents.isFocused()
          )
            throw new Error('请先打开并选中插件页面');
          if (typeof args[1] !== 'string' || Buffer.byteLength(args[1]) > 16 * 1024)
            throw new Error('计划草稿过大');
          return { ok: true, created: await create(JSON.parse(args[1])) };
        } catch (cause) {
          return { ok: false, error: error(cause).message };
        }
      });
      contents.on('before-input-event', (event, input) => {
        if (
          input.type === 'keyDown' &&
          input.key === 'F6' &&
          !input.shift &&
          !input.control &&
          !input.alt &&
          !input.meta &&
          state.view?.getVisible() &&
          state.parent &&
          !state.parent.isDestroyed()
        ) {
          event.preventDefault();
          state.parent.webContents.focus();
        }
      });
    }
    const prevent = (event: Electron.Event) => event.preventDefault();
    contents.on('will-navigate', prevent);
    contents.on('will-frame-navigate', prevent);
    contents.on('will-redirect', prevent);
    contents.on('will-attach-webview', prevent);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('preload-error', (_event, _file, cause) => this.fail(state, cause));
    contents.on('render-process-gone', (_event, details) => {
      if (!state.stopping) this.fail(state, new Error('插件独立进程已退出：' + details.reason));
    });
    contents.on('unresponsive', () => this.fail(state, new Error('插件独立进程无响应')));
    contents.on('destroyed', () => {
      if (!state.stopping) this.fail(state, new Error('插件独立窗口意外关闭'));
    });
    context.signal.addEventListener('abort', state.abort, { once: true });
    if (!this.page)
      context.onDispose(() =>
        this.current === state ? this.deactivate() : (state.closing ?? state.cleanup),
      );
    state.activation = (async () => {
      try {
        await this.bounded(state, Promise.all([contents.loadURL(documentURL), ready]), '插件启动');
        this.assertCurrent(state);
        if (contents.mainFrame.origin !== 'null') throw new Error('插件页面未获得隔离的不透明来源');
        const pid = contents.getOSProcessId();
        if (
          !pid ||
          webContents
            .getAllWebContents()
            .some(
              (other) =>
                other !== contents && !other.isDestroyed() && other.getOSProcessId() === pid,
            )
        )
          throw new Error('插件没有获得独立渲染进程');
        await this.command(state, 'start', {
          code: this.options.code,
          permissions: context.permissions ?? [],
          ...(this.page ? { pageID: this.page.id, appearance: this.page.appearance } : {}),
        });
        this.assertCurrent(state);
        state.activated = true;
        state.lastPong = Date.now();
        state.heartbeat = setInterval(() => {
          if (state.stopping || contents.isDestroyed()) return;
          try {
            if (Date.now() - state.lastPong > 2500) throw new Error('插件心跳超时');
            const metric = app
              .getAppMetrics()
              .find((item) => item.pid === contents.getOSProcessId());
            if (metric && metric.memory.workingSetSize > 256 * 1024)
              throw new Error('插件独立进程超过内存配额');
            contents.send(state.control, { token, type: 'ping' });
          } catch (cause) {
            this.fail(state, cause);
          }
        }, 500);
      } catch (cause) {
        if (!context.signal.aborted && !state.stopping) this.fail(state, cause);
        throw error(cause);
      }
    })();
    return state.activation;
  }
  private assertCurrent(state: RuntimeSession) {
    if (
      this.current !== state ||
      state.stopping ||
      state.destroyed ||
      state.context.signal.aborted ||
      state.contents.isDestroyed()
    )
      throw new Error('插件独立进程会话已停止');
  }
  private sender(
    state: RuntimeSession,
    event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent,
    args: unknown[],
  ) {
    if (
      state.destroyed ||
      state.contents.isDestroyed() ||
      event.sender !== state.contents ||
      !event.senderFrame ||
      event.senderFrame !== state.contents.mainFrame ||
      (event.senderFrame.url !== state.documentURL &&
        !(this.page && event.senderFrame.url.startsWith(state.documentURL + '#'))) ||
      args.length !== 2 ||
      args[0] !== state.token
    )
      throw new Error('插件消息来源无效');
  }
  private receive(state: RuntimeSession, event: Electron.IpcMainEvent, args: unknown[]) {
    try {
      this.sender(state, event, args);
    } catch {
      // A different frame/window must not consume this plugin's quota or stop it.
      return;
    }
    try {
      if (Date.now() - state.eventRateStarted >= 1000) {
        state.eventRateStarted = Date.now();
        state.eventRateCalls = 0;
      }
      if (
        ++state.eventRateCalls > 64 ||
        typeof args[1] !== 'string' ||
        Buffer.byteLength(args[1]) > maxData + 4096
      )
        throw new Error('插件消息超过配额');
      const value: unknown = JSON.parse(args[1]);
      if (!object(value)) throw new Error('插件消息格式无效');
      if (value.type === 'ready') {
        state.readyResolve();
        return;
      }
      if (value.type === 'pong') {
        state.lastPong = Date.now();
        return;
      }
      if (value.type === 'fatal')
        throw new Error(
          typeof value.error === 'string' ? value.error.slice(0, 512) : '插件脚本失败',
        );
      if (
        value.type !== 'result' ||
        typeof value.id !== 'number' ||
        !Number.isSafeInteger(value.id) ||
        typeof value.ok !== 'boolean'
      )
        throw new Error('插件响应格式无效');
      const pending = state.pending.get(value.id);
      if (!pending) return;
      state.pending.delete(value.id);
      clearTimeout(pending.timer);
      if (value.ok) pending.resolve(value.value);
      else
        pending.reject(
          new Error(typeof value.error === 'string' ? value.error.slice(0, 512) : '插件执行失败'),
        );
    } catch (cause) {
      this.fail(state, cause);
    }
  }
  private async storage(
    state: RuntimeSession,
    event: Electron.IpcMainInvokeEvent,
    args: unknown[],
  ): Promise<string> {
    let counted = false;
    try {
      this.sender(state, event, args);
      this.assertCurrent(state);
      if (Date.now() - state.rateStarted >= 1000) {
        state.rateStarted = Date.now();
        state.rateCalls = 0;
      }
      if (state.storagePending >= 8 || ++state.storageCalls > 1024 || ++state.rateCalls > 64)
        throw new Error('插件存储调用超过配额');
      if (typeof args[1] !== 'string' || Buffer.byteLength(args[1]) > maxStorage + 512)
        throw new Error('插件存储消息过大');
      const request: unknown = JSON.parse(args[1]);
      if (
        !object(request) ||
        Object.keys(request).some((key) => !['method', 'key', 'value'].includes(key)) ||
        typeof request.key !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(request.key)
      )
        throw new Error('插件存储请求无效');
      state.storagePending++;
      counted = true;
      let value: JsonValue | undefined;
      if (request.method === 'get') value = await state.context.storage.get(request.key);
      else if (request.method === 'set') {
        const data = JSON.parse(json(request.value, maxStorage)) as JsonValue;
        await state.context.storage.set(request.key, data);
      } else if (request.method === 'delete') await state.context.storage.delete(request.key);
      else throw new Error('插件存储方法未授权');
      this.assertCurrent(state);
      return json({ ok: true, ...(value === undefined ? {} : { value }) }, maxStorage + 1024);
    } catch (cause) {
      return JSON.stringify({ ok: false, error: error(cause).message });
    } finally {
      if (counted) state.storagePending--;
    }
  }
  private bounded<T>(state: RuntimeSession, operation: Promise<T>, label: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const failure = new Error(label + '超时，已结束插件独立进程');
        this.fail(state, failure);
        reject(failure);
      }, this.options.timeoutMs ?? 5000);
      operation.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (cause) => {
          clearTimeout(timer);
          reject(cause);
        },
      );
    });
  }
  private command(
    state: RuntimeSession,
    type: 'start' | 'parse' | 'action' | 'deactivate',
    payload: Record<string, unknown> = {},
    timeout = this.options.timeoutMs ?? 5000,
  ): Promise<unknown> {
    if (type !== 'deactivate') this.assertCurrent(state);
    if (
      state.destroyed ||
      state.contents.isDestroyed() ||
      state.pending.size >= 4 ||
      state.nextID >= 4096
    )
      return Promise.reject(new Error('插件命令超过配额或进程已停止'));
    const id = ++state.nextID;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const failure = new Error(
          type === 'deactivate' ? '插件停用超时，已结束独立进程' : '插件执行超时，已结束独立进程',
        );
        this.fail(state, failure);
        reject(failure);
      }, timeout);
      state.pending.set(id, { resolve, reject, timer });
      state.contents.send(state.control, { token: state.token, id, type, ...payload });
    });
  }
  /** A page owns its JS realm. Closing a page destroys all DOM, timers and listeners in it. */
  createPage(
    pageID: string,
    signal: AbortSignal,
    appearance: PluginPageAppearance,
    createPlan: PageOptions['createPlan'],
  ): PluginPageInstance {
    const parent = this.current;
    if (!parent?.activated) throw new Error('插件尚未激活');
    this.assertCurrent(parent);
    const options = { id: pageID, appearance, createPlan };
    const runtime = new ExternalPluginRuntime(this.options, options);
    const context = { ...parent.context, signal: AbortSignal.any([signal, parent.context.signal]) };
    return {
      start: () => runtime.activate(context),
      setAppearance: (next) => {
        options.appearance = next;
        const state = runtime.current;
        if (state && !state.stopping && !state.contents.isDestroyed())
          state.contents.send(state.control, {
            token: state.token,
            type: 'appearance',
            appearance: next,
          });
      },
      focus: () => {
        const state = runtime.current;
        if (
          state?.view?.getVisible() &&
          state.parent?.isVisible() &&
          !state.stopping &&
          !state.contents.isDestroyed()
        )
          state.contents.focus();
      },
      place: (window, bounds) => {
        const state = runtime.current;
        if (!state?.activated || !state.view || state.stopping || state.contents.isDestroyed())
          return;
        if (!bounds) {
          state.view.setVisible(false);
          return;
        }
        if (!state.parent) {
          window.contentView.addChildView(state.view);
          state.parent = window;
        }
        state.view.setBounds(bounds);
        state.view.setVisible(true);
      },
      close: () => runtime.deactivate(),
    };
  }
  private detachPage(state: RuntimeSession) {
    if (state.view && state.parent && !state.parent.isDestroyed()) {
      state.view.setVisible(false);
      state.parent.contentView.removeChildView(state.view);
    }
    state.parent = undefined;
  }
  async runAction(input: ExternalActionInput): Promise<string> {
    const state = this.current;
    if (!state?.activated) throw new Error('插件尚未激活');
    if (state.pending.size) throw new Error('插件正在处理另一项操作，请稍候');
    const result = await this.command(state, 'action', { input });
    this.assertCurrent(state);
    return actionResultText(result);
  }
  async parseTimetable(input: ExternalTimetableInput): Promise<unknown> {
    const state = this.current;
    if (!state || !state.activated) throw new Error('插件尚未激活');
    this.assertCurrent(state);
    if (
      !input ||
      typeof input.html !== 'string' ||
      Buffer.byteLength(input.html) > maxData ||
      typeof input.url !== 'string' ||
      input.url.length > 3000
    )
      throw new Error('课表页面快照无效或超过 2 MiB');
    const url = new URL(input.url);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new Error('课表来源必须是 HTTPS 网页');
    if (state.pending.size) throw new Error('插件正在处理另一份课表，请稍候');
    try {
      const value = await this.command(state, 'parse', {
        input: { html: input.html, url: url.href },
      });
      this.assertCurrent(state);
      if (!object(value)) throw new Error('课表解析器必须返回 JSON 对象');
      return JSON.parse(json(value, maxData));
    } catch (cause) {
      if (!state.stopping) this.fail(state, cause);
      throw error(cause);
    }
  }
  private rejectPending(state: RuntimeSession, cause: Error) {
    state.readyReject(cause);
    for (const pending of state.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(cause);
    }
    state.pending.clear();
  }
  private fail(state: RuntimeSession, cause: unknown) {
    if (state.destroyed || state.failure) return;
    const failure = error(cause),
      report = !state.stopping;
    state.failure = failure;
    state.stopping = true;
    this.rejectPending(state, failure);
    if (report) {
      try {
        this.options.onFailure?.(failure);
      } catch {
        /* Observers cannot keep a failed process alive. */
      }
    }
    void this.teardown(state).catch(() => {});
  }
  deactivate(): Promise<void> {
    const state = this.current;
    if (!state) return Promise.resolve();
    if (state.closing) return state.closing;
    if (state.failure) return this.teardown(state);
    state.stopping = true;
    this.detachPage(state);
    if (state.heartbeat) clearInterval(state.heartbeat);
    this.rejectPending(state, new Error('插件已停用'));
    state.closing = (async () => {
      // Access is already revoked. Let the host finish synchronous window teardown
      // before starting the renderer's cleanup deadline.
      if (state.activated) await setImmediate();
      let failure: unknown = state.failure;
      if (!failure && state.activated && !state.contents.isDestroyed()) {
        try {
          await this.command(state, 'deactivate', {}, 750);
        } catch (cause) {
          failure = cause;
        }
      }
      try {
        await this.teardown(state);
      } catch (cause) {
        failure ??= cause;
      }
      if (failure) throw error(failure);
    })();
    return state.closing;
  }
  private teardown(state: RuntimeSession): Promise<void> {
    if (state.cleanup) return state.cleanup;
    state.stopping = true;
    state.destroyed = true;
    this.detachPage(state);
    if (state.heartbeat) clearInterval(state.heartbeat);
    this.rejectPending(state, state.failure ?? new Error('插件进程已关闭'));
    state.context.signal.removeEventListener('abort', state.abort);
    ipcMain.removeListener(state.events, state.receive);
    ipcMain.removeHandler(state.storage);
    if (this.page) ipcMain.removeHandler('teachshell:plugin-page-plan:' + state.token);
    if (!state.contents.isDestroyed()) {
      const contents = state.contents,
        pid = contents.getOSProcessId();
      // A dedicated partition isolates this process; still verify again before killing it.
      if (
        pid &&
        !webContents
          .getAllWebContents()
          .some(
            (other) => other !== contents && !other.isDestroyed() && other.getOSProcessId() === pid,
          )
      )
        contents.forcefullyCrashRenderer();
      if (state.win && !state.win.isDestroyed()) state.win.destroy();
      else if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
    }
    state.cleanup = (async () => {
      try {
        const results = await Promise.allSettled([
          new Promise<void>((resolve) => state.proxy.close(() => resolve())),
          state.isolated.closeAllConnections(),
          state.isolated.clearStorageData(),
          state.isolated.clearCache(),
          state.isolated.clearAuthCache(),
        ]);
        const failure = results.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        if (failure) throw failure.reason;
      } finally {
        clearSessionHandlers(state.isolated, state.download);
        if (this.current === state) this.current = undefined;
      }
    })();
    return state.cleanup;
  }
}
