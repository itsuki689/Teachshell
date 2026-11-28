import { BrowserWindow, session } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { WebsiteResult } from '../../../shared/api.ts';
import { observationSource, readObservation } from './observation.ts';
import { TeachingLoginSession, TeachingLoginRecovery } from './login-session.ts';
import type { LoginStatus } from './login-session.ts';
import type { LoginStorage } from './login-storage.ts';
import { desktopLoginStorage, clearLegacyLoginPartitions } from './login-electron.ts';
import type { LoginBrowserOptions } from './login-electron.ts';
import { websiteAdapters, loginAdapterID } from './adapters/index.ts';
import { adapterURL, WebsiteAdapterRegistry } from './adapters/registry.ts';
export type { WebsiteKind } from '../../../shared/website.ts';
export const websiteURL = (raw: string, selector: string): URL =>
  adapterURL(raw, websiteAdapters.resolve(selector));
export class WebsiteBrowser {
  private windows = new Map<string, BrowserWindow>();
  private scripts: string;
  private scope: string;
  private adapters: WebsiteAdapterRegistry;
  private login?: TeachingLoginSession;
  private initialization: Promise<void>;
  private preferenceIssue = '';
  private legacyIssue = '';
  private storage: LoginStorage;
  private closed = false;
  private closing?: Promise<void>;
  private visibleRecovery = new TeachingLoginRecovery();
  private cookieChanged = () => this.login?.cookiesChanged();
  constructor(
    scripts: string,
    scope: string,
    options: LoginBrowserOptions = {},
    adapters: WebsiteAdapterRegistry = websiteAdapters,
  ) {
    this.scripts = scripts;
    this.scope = scope;
    this.adapters = adapters;
    const isolated = session.fromPartition(this.partition('teaching'));
    isolated.cookies.on('changed', this.cookieChanged);
    const storage = desktopLoginStorage(scope, options);
    this.storage = storage;
    this.initialization = (async () => {
      let enabled = false;
      try {
        enabled = await storage.loadEnabled();
      } catch {
        this.preferenceIssue = '登录偏好无法读取；本次不会恢复保存的会话';
      }
      try {
        await clearLegacyLoginPartitions(scope);
      } catch {
        this.legacyIssue = '旧版登录缓存未能清除；当前仅使用隔离内存会话';
      }
      this.login = new TeachingLoginSession({
        enabled,
        storage,
        changed: () => options.onLoginState?.(this.loginStatus()),
        jar: {
          all: async () =>
            (await isolated.cookies.get({})).map((c) => ({
              ...c,
              domain: c.domain ?? '',
              path: c.path ?? '',
            })),
          set: (cookie) =>
            isolated.cookies.set({ ...cookie, url: 'https://selearning.nju.edu.cn' + cookie.path }),
        },
      });
      if (this.closed) this.login.close();
      else options.onLoginState?.(this.loginStatus());
    })();
    isolated.on('will-download', (event) => event.preventDefault());
  }
  partition(selector: string) {
    return this.adapters.partition(this.scope, selector);
  }
  async prepareLogin() {
    await this.initialization;
    if (this.closed) throw new Error('网站会话已关闭');
    await this.login!.prepare();
    if (this.closed) throw new Error('网站会话已关闭');
    return this.loginStatus();
  }
  loginStatus(): LoginStatus {
    const status = this.login?.state() ?? {
      enabled: false,
      status: '正在准备隔离登录会话',
      hasIssue: false,
      loginState: 'unknown',
      canProbe: false,
    };
    const startupIssue = [
      this.storage.preferencesValid ? '' : this.preferenceIssue,
      this.legacyIssue,
      this.storage.warning,
    ]
      .filter(Boolean)
      .join('\n');
    return startupIssue ? { ...status, status: startupIssue, hasIssue: true } : status;
  }
  async setRememberLogin(enabled: boolean) {
    await this.initialization;
    await this.login!.setEnabled(enabled);
    if (this.storage.preferencesValid) this.preferenceIssue = '';
    if (this.legacyIssue) await this.retryStartupCleanup();
    return this.loginStatus();
  }
  async retryLogin() {
    await this.initialization;
    await this.login!.retry();
    if (this.storage.preferencesValid) this.preferenceIssue = '';
    if (this.legacyIssue) await this.retryStartupCleanup();
    return this.loginStatus();
  }
  private async retryStartupCleanup() {
    try {
      await clearLegacyLoginPartitions(this.scope);
      this.legacyIssue = '';
    } catch {
      this.legacyIssue = '旧版登录缓存未能清除；当前仅使用隔离内存会话';
    }
  }
  async flushLogin() {
    await this.initialization;
    await this.login!.saveNow();
  }
  /** Observe only the visible page's signed-in account; never read course contents. */
  private async observeLogin(win: BrowserWindow) {
    const url = win.webContents.getURL();
    if (new URL(url).origin !== 'https://selearning.nju.edu.cn') return;
    const check = this.login!.beginCheck();
    try {
      const script = await fs.readFile(path.join(this.scripts, 'login.js'), 'utf8');
      if (this.closed || win.isDestroyed()) return;
      const observation = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
        { code: observationSource(script, 'login') },
      ]);
      if (this.closed || win.isDestroyed()) return;
      const result = readObservation(observation, 'login', url, win.webContents.getURL());
      const data = result.data as { accountID?: unknown };
      if (typeof data?.accountID !== 'string' || !/^\d{1,64}$/.test(data.accountID)) {
        this.login!.failCheck(check);
        return;
      }
      this.login!.didAuthenticate(data.accountID, check);
    } catch {
      this.login?.failCheck(check);
    }
  }
  async open(url: string, selector: string) {
    const adapter = this.adapters.resolve(selector);
    adapterURL(url, adapter);
    const remembersLogin = adapter.id === loginAdapterID;
    await this.prepareLogin();
    if (this.closed) throw new Error('网站会话已关闭');
    if (remembersLogin) {
      this.visibleRecovery.begin(url);
      this.login!.setLoginState('checking');
    }
    let win = this.windows.get(adapter.id);
    if (win && !win.isDestroyed()) {
      await win.loadURL(url);
      win.show();
      return;
    }
    const partition = this.partition(adapter.id);
    const isolated = session.fromPartition(partition);
    isolated.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    win = new BrowserWindow({
      width: 1120,
      height: 800,
      title: adapter.name,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    this.windows.set(adapter.id, win);
    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        adapterURL(url, adapter);
        void win!.loadURL(url);
      } catch {}
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      try {
        adapterURL(url, adapter);
        if (
          remembersLogin &&
          new URL(url).hostname === 'selearning.nju.edu.cn' &&
          new URL(url).pathname === '/login/logout.php'
        ) {
          this.visibleRecovery.cancel();
          void this.login?.needsLogin(true);
        }
      } catch {
        e.preventDefault();
      }
    });
    win.webContents.on('will-redirect', (e, url) => {
      try {
        adapterURL(url, adapter);
      } catch {
        e.preventDefault();
      }
    });
    isolated.on('will-download', (event) => event.preventDefault());
    win.webContents.on('did-finish-load', () => {
      if (!remembersLogin || this.closed || win!.isDestroyed()) return;
      const loaded = win!.webContents.getURL(),
        next = this.visibleRecovery.next(loaded);
      if (next) {
        this.login?.setLoginState('renewing');
        void win!.loadURL(next).catch(() => {});
        return;
      }
      if (this.isLoginURL(loaded)) {
        void this.login?.needsLogin();
        return;
      }
      void this.observeLogin(win!);
    });
    win.on('closed', () => {
      if (this.windows.get(adapter.id) === win) this.windows.delete(adapter.id);
    });
    await win.loadURL(url);
  }
  private isLoginURL(raw: string) {
    try {
      const u = new URL(raw);
      return (
        u.hostname === 'authserver.nju.edu.cn' ||
        (u.hostname === 'selearning.nju.edu.cn' && u.pathname === '/login/index.php')
      );
    } catch {
      return false;
    }
  }
  async inspect(selector: string): Promise<WebsiteResult> {
    const adapter = this.adapters.resolve(selector);
    if (adapter.kind !== 'timetable' || !adapter.parser)
      throw new Error('教学平台仅支持浏览，不提供课程或资料导入');
    await this.prepareLogin();
    if (this.closed) throw new Error('网站会话已关闭');
    const win = this.windows.get(adapter.id);
    if (!win || win.isDestroyed()) throw new Error('请先打开网站并登录，进入课程或课表页面');
    const url = win.webContents.getURL();
    adapterURL(url, adapter);
    const script = await fs.readFile(path.join(this.scripts, adapter.parser), 'utf8');
    if (this.closed || win.isDestroyed()) throw new Error('网站会话已关闭');
    const observation = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: observationSource(script, 'timetable') },
    ]);
    if (this.closed || win.isDestroyed()) throw new Error('网站会话已关闭');
    return {
      ...readObservation(observation, 'timetable', url, win.webContents.getURL()),
      adapterID: adapter.id,
    };
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.login?.close();
    this.visibleRecovery.cancel();
    this.closing = (async () => {
      await this.initialization;
      await this.login?.close();
      session
        .fromPartition(this.partition('teaching'))
        .cookies.removeListener('changed', this.cookieChanged);
      for (const win of this.windows.values()) if (!win.isDestroyed()) win.close();
      this.windows.clear();
      await Promise.all(
        this.adapters.all().map(async (adapter) => {
          const isolated = session.fromPartition(this.partition(adapter.id));
          await isolated.clearStorageData();
          await isolated.clearCache();
          await isolated.clearAuthCache();
          await isolated.closeAllConnections();
        }),
      );
    })();
    return this.closing;
  }
}
