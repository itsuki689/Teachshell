import { BrowserWindow, session } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { WebsiteResult } from '../../../shared/api.ts';
import type { PluginPermission } from '../../../shared/plugins.ts';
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
export interface WebsiteAccess {
  check(id: string, permission: PluginPermission, url?: string): void;
}
const loginURL = 'https://selearning.nju.edu.cn/';
export class WebsiteBrowser {
  private windows = new Map<string, BrowserWindow>();
  private downloadHandlers = new Map<string, (event: { preventDefault(): void }) => void>();
  private scripts: string;
  private scope: string;
  private adapters: WebsiteAdapterRegistry;
  private options: LoginBrowserOptions;
  private access?: WebsiteAccess;
  private epochs = new Map<string, number>();
  private inactive = new Set<string>();
  private deactivating = new Map<string, Promise<void>>();
  private login?: TeachingLoginSession;
  private initialization?: Promise<TeachingLoginSession>;
  private loginOperations = new Set<Promise<unknown>>();
  private loginEnabled = false;
  private flushing?: { login: TeachingLoginSession; changes: number };
  private flushOperation?: Promise<void>;
  private preferenceIssue = '';
  private legacyIssue = '';
  private storage: LoginStorage;
  private storageClosed = false;
  private closed = false;
  private closing?: Promise<void>;
  private visibleRecovery = new TeachingLoginRecovery();
  private cookieChanged = () => {
    const login = this.login;
    if (!login || !this.loginAllowed(login, this.epoch(loginAdapterID))) return;
    // Chromium can deliver this event after cookies.set() resolves. During the
    // final save, record it for another snapshot instead of invalidating saveNow.
    if (this.flushing?.login === login) this.flushing.changes++;
    else login.cookiesChanged();
  };
  constructor(
    scripts: string,
    scope: string,
    options: LoginBrowserOptions = {},
    adapters: WebsiteAdapterRegistry = websiteAdapters,
    access?: WebsiteAccess,
    private externalParsers: ReadonlyMap<
      string,
      (html: string, url: string) => Promise<unknown>
    > = new Map(),
  ) {
    this.scripts = scripts;
    this.scope = scope;
    this.adapters = adapters;
    this.options = options;
    this.access = access;
    this.storage = desktopLoginStorage(scope, options);
    const isolated = session.fromPartition(this.partition(loginAdapterID));
    isolated.cookies.on('changed', this.cookieChanged);
    this.blockDownloads(loginAdapterID);
    // Secret access is lazy: a disabled plugin must not restore a saved login at startup.
  }
  partition(selector: string) {
    return this.adapters.partition(this.scope, selector);
  }
  private blockDownloads(id: string) {
    if (this.downloadHandlers.has(id)) return;
    const preventDownload = (event: { preventDefault(): void }) => event.preventDefault();
    session.fromPartition(this.partition(id)).on('will-download', preventDownload);
    this.downloadHandlers.set(id, preventDownload);
  }
  private epoch(id: string) {
    return this.epochs.get(id) ?? 0;
  }
  private check(id: string, permission: PluginPermission, url?: string, epoch?: number) {
    if (this.closed) throw new Error('网站会话已关闭');
    if (epoch !== undefined && (epoch !== this.epoch(id) || this.inactive.has(id)))
      throw new Error('网站操作已失效，请重新打开网站');
    this.access?.check(id, permission, url);
    if (url) adapterURL(url, this.adapters.resolve(id));
  }
  /** A newly authorized action can reactivate; an action from an older generation cannot. */
  private async begin(id: string, permission: PluginPermission, url?: string) {
    const epoch = this.epoch(id);
    this.check(id, permission, url);
    await this.deactivating.get(id);
    this.check(id, permission, url);
    if (epoch !== this.epoch(id)) throw new Error('网站操作已失效，请重新打开网站');
    this.inactive.delete(id);
    return epoch;
  }
  private track<T>(operation: Promise<T>): Promise<T> {
    this.loginOperations.add(operation);
    void operation.then(
      () => this.loginOperations.delete(operation),
      () => this.loginOperations.delete(operation),
    );
    return operation;
  }
  private checkLogin(login: TeachingLoginSession, epoch: number) {
    if (
      this.login !== login ||
      this.closed ||
      this.inactive.has(loginAdapterID) ||
      epoch !== this.epoch(loginAdapterID)
    )
      throw new Error('教学登录会话已暂停');
    // The host flushes an already active login before closing/switching libraries. That
    // final save may run after its public entry points have stopped accepting actions.
    if (this.flushing?.login !== login) this.check(loginAdapterID, 'website.open', loginURL, epoch);
  }
  private loginAllowed(login: TeachingLoginSession, epoch: number) {
    try {
      this.checkLogin(login, epoch);
      return true;
    } catch {
      return false;
    }
  }
  private async ensureLogin(epoch: number): Promise<TeachingLoginSession> {
    this.check(loginAdapterID, 'website.open', loginURL, epoch);
    if (this.login) return this.login;
    if (this.initialization) return this.initialization;
    if (this.storageClosed) {
      // Keychain cancellation permanently closes its helper client. Keep preferences
      // and credentials on disk, but create a fresh client when access is restored.
      this.storage = desktopLoginStorage(this.scope, this.options);
      this.storageClosed = false;
    }
    const storage = this.storage;
    const initialization = (async () => {
      let enabled = false;
      try {
        enabled = await storage.loadEnabled();
      } catch {
        this.preferenceIssue = '登录偏好无法读取；本次不会恢复保存的会话';
      }
      this.check(loginAdapterID, 'website.open', loginURL, epoch);
      this.loginEnabled = enabled;
      await this.retryStartupCleanup();
      this.check(loginAdapterID, 'website.open', loginURL, epoch);
      const isolated = session.fromPartition(this.partition(loginAdapterID));
      const login: TeachingLoginSession = new TeachingLoginSession({
        enabled,
        storage: {
          cancel: () => storage.cancel(),
          // An explicit opt-out already in flight must finish its authorized deletion
          // on shutdown. Merely deactivating a plugin never calls these two methods.
          setEnabled: (value) => this.track(storage.setEnabled(value)),
          remove: (interactive) => this.track(storage.remove(interactive)),
          read: (interactive) =>
            this.track(
              (async () => {
                this.checkLogin(login, epoch);
                const value = await storage.read(interactive);
                this.checkLogin(login, epoch);
                return value;
              })(),
            ),
          write: (value, interactive, valid) =>
            this.track(
              storage.write(value, interactive, () => valid() && this.loginAllowed(login, epoch)),
            ),
        },
        changed: () => {
          if (this.login !== login || epoch !== this.epoch(loginAdapterID)) return;
          this.loginEnabled = login.state().enabled;
          this.options.onLoginState?.(this.loginStatus());
        },
        jar: {
          all: () =>
            this.track(
              (async () => {
                this.checkLogin(login, epoch);
                const cookies = await isolated.cookies.get({});
                this.checkLogin(login, epoch);
                return cookies.map((c) => ({ ...c, domain: c.domain ?? '', path: c.path ?? '' }));
              })(),
            ),
          set: (cookie) =>
            this.track(
              (async () => {
                this.checkLogin(login, epoch);
                await isolated.cookies.set({ ...cookie, url: loginURL.slice(0, -1) + cookie.path });
                this.checkLogin(login, epoch);
              })(),
            ),
        },
      });
      this.login = login;
      this.options.onLoginState?.(this.loginStatus());
      return login;
    })();
    this.initialization = initialization;
    try {
      return await initialization;
    } finally {
      if (this.initialization === initialization) this.initialization = undefined;
    }
  }
  async prepareLogin() {
    const epoch = await this.begin(loginAdapterID, 'website.open', loginURL);
    const login = await this.ensureLogin(epoch);
    this.checkLogin(login, epoch);
    await this.track(login.prepare());
    this.checkLogin(login, epoch);
    return this.loginStatus();
  }
  loginStatus(): LoginStatus {
    const status = this.login?.state() ?? {
      enabled: this.loginEnabled,
      status: '正在准备隔离登录会话',
      hasIssue: false,
      loginState: 'unknown',
      canProbe: false,
    };
    try {
      this.check(loginAdapterID, 'website.open', loginURL, this.epoch(loginAdapterID));
    } catch {
      return {
        enabled: status.enabled,
        status: '教学网站插件已暂停，登录记忆设置与安全存储保持不变',
        hasIssue: false,
        loginState: 'unknown',
        canProbe: false,
      };
    }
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
    const epoch = await this.begin(loginAdapterID, 'website.open', loginURL);
    const login = await this.ensureLogin(epoch);
    this.checkLogin(login, epoch);
    await this.track(login.setEnabled(enabled));
    this.checkLogin(login, epoch);
    if (this.storage.preferencesValid) this.preferenceIssue = '';
    if (this.legacyIssue) await this.retryStartupCleanup();
    this.checkLogin(login, epoch);
    return this.loginStatus();
  }
  async retryLogin() {
    const epoch = await this.begin(loginAdapterID, 'website.open', loginURL);
    const login = await this.ensureLogin(epoch);
    this.checkLogin(login, epoch);
    await this.track(login.retry());
    this.checkLogin(login, epoch);
    if (this.storage.preferencesValid) this.preferenceIssue = '';
    if (this.legacyIssue) await this.retryStartupCleanup();
    this.checkLogin(login, epoch);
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
  flushLogin(): Promise<void> {
    // This is a host shutdown operation, not a new plugin action. Do not initialize
    // or reactivate an absent/disabled session just to flush it.
    if (this.flushOperation) return this.flushOperation;
    const login = this.login;
    if (!login || this.closed || this.inactive.has(loginAdapterID)) return Promise.resolve();
    const flushing = { login, changes: 0 };
    this.flushing = flushing;
    const operation = (async () => {
      // A continuously changing page cannot keep application shutdown pending forever.
      for (let attempt = 0; attempt < 8; attempt++) {
        const changes = flushing.changes;
        await this.track(login.saveNow());
        if (this.login !== login || this.closed || this.inactive.has(loginAdapterID)) return;
        if (flushing.changes === changes) return;
      }
      throw new Error('教学登录会话仍在变化，未能完成最后保存');
    })();
    this.flushOperation = operation;
    const finish = () => {
      if (this.flushing === flushing) this.flushing = undefined;
      if (this.flushOperation === operation) this.flushOperation = undefined;
    };
    void operation.then(finish, finish);
    return operation;
  }
  private checkWindow(
    id: string,
    win: BrowserWindow,
    epoch: number,
    permission: PluginPermission = 'website.open',
  ) {
    this.check(id, permission, undefined, epoch);
    if (win.isDestroyed() || this.windows.get(id) !== win)
      throw new Error('网站操作已失效，请重新打开网站');
    this.check(id, 'website.open', win.webContents.getURL(), epoch);
  }
  /** Observe only the visible page's signed-in account; never read course contents. */
  private async observeLogin(win: BrowserWindow, epoch: number, login: TeachingLoginSession) {
    const url = win.webContents.getURL();
    if (new URL(url).origin !== 'https://selearning.nju.edu.cn') return;
    const check = login.beginCheck();
    try {
      this.checkLogin(login, epoch);
      const script = await fs.readFile(path.join(this.scripts, 'login.js'), 'utf8');
      this.checkWindow(loginAdapterID, win, epoch);
      this.checkLogin(login, epoch);
      const observation = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
        { code: observationSource(script, 'login') },
      ]);
      this.checkWindow(loginAdapterID, win, epoch);
      this.checkLogin(login, epoch);
      const result = readObservation(observation, 'login', url, win.webContents.getURL());
      const data = result.data as { accountID?: unknown };
      if (typeof data?.accountID !== 'string' || !/^\d{1,64}$/.test(data.accountID)) {
        login.failCheck(check);
        return;
      }
      login.didAuthenticate(data.accountID, check);
    } catch {
      login.failCheck(check);
    }
  }
  async open(url: string, selector: string) {
    const adapter = this.adapters.resolve(selector);
    const epoch = await this.begin(adapter.id, 'website.open', url);
    const remembersLogin = adapter.id === loginAdapterID;
    const login = remembersLogin ? await this.ensureLogin(epoch) : undefined;
    if (login) {
      await this.track(login.prepare());
      this.checkLogin(login, epoch);
      this.visibleRecovery.begin(url);
      login.setLoginState('checking');
    }
    this.check(adapter.id, 'website.open', url, epoch);
    let win = this.windows.get(adapter.id);
    if (win && !win.isDestroyed()) {
      await win.loadURL(url);
      this.checkWindow(adapter.id, win, epoch);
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
    const current = win;
    this.windows.set(adapter.id, current);
    current.webContents.setWindowOpenHandler(({ url }) => {
      try {
        this.check(adapter.id, 'website.open', url, epoch);
        void current.loadURL(url).catch(() => {});
      } catch {}
      return { action: 'deny' };
    });
    // These are top-level webpage/navigation permissions, not a network sandbox:
    // school pages may still load their usual images, scripts and SSO subresources.
    current.webContents.on('will-navigate', (event, destination) => {
      try {
        this.check(adapter.id, 'website.open', destination, epoch);
        if (
          login &&
          new URL(destination).hostname === 'selearning.nju.edu.cn' &&
          new URL(destination).pathname === '/login/logout.php'
        ) {
          this.checkLogin(login, epoch);
          this.visibleRecovery.cancel();
          void this.track(login.needsLogin(true));
        }
      } catch {
        event.preventDefault();
      }
    });
    current.webContents.on('will-redirect', (event, destination) => {
      try {
        this.check(adapter.id, 'website.open', destination, epoch);
      } catch {
        event.preventDefault();
      }
    });
    this.blockDownloads(adapter.id);
    current.webContents.on('did-finish-load', () => {
      if (!login) return;
      try {
        this.checkWindow(adapter.id, current, epoch);
        this.checkLogin(login, epoch);
        const loaded = current.webContents.getURL(),
          next = this.visibleRecovery.next(loaded);
        if (next) {
          this.check(adapter.id, 'website.open', next, epoch);
          login.setLoginState('renewing');
          void current.loadURL(next).catch(() => {});
          return;
        }
        if (this.isLoginURL(loaded)) {
          void this.track(login.needsLogin());
          return;
        }
        void this.observeLogin(current, epoch, login);
      } catch {}
    });
    current.on('closed', () => {
      if (this.windows.get(adapter.id) === current) this.windows.delete(adapter.id);
    });
    await current.loadURL(url);
    this.checkWindow(adapter.id, current, epoch);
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
    const epoch = await this.begin(adapter.id, 'timetable.read');
    const win = this.windows.get(adapter.id);
    if (!win || win.isDestroyed()) throw new Error('请先打开网站并登录，进入课程或课表页面');
    this.checkWindow(adapter.id, win, epoch, 'timetable.read');
    const url = win.webContents.getURL();
    const external = this.externalParsers.get(adapter.id);
    if (external) {
      // Only this fixed, host-owned snapshot code executes in the school page.
      const snapshot = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
        {
          code: `(() => {
        const href = location.href, title = document.title;
        const body = document.body.cloneNode(true);
        body.querySelectorAll('script,style,iframe,object,embed,input,textarea').forEach(node => node.remove());
        for (const node of body.querySelectorAll('*')) for (const attribute of [...node.attributes])
          if (/^on/i.test(attribute.name) || ['src','srcset','action','formaction','value','nonce'].includes(attribute.name)) node.removeAttribute(attribute.name);
        const html = body.outerHTML;
        if (html.length > 2 * 1024 * 1024) throw new Error('课表页面过大');
        return { href, title, html };
      })()`,
        },
      ]);
      this.checkWindow(adapter.id, win, epoch, 'timetable.read');
      if (
        !snapshot ||
        snapshot.href !== url ||
        typeof snapshot.html !== 'string' ||
        snapshot.html.length > 2 * 1024 * 1024
      )
        throw new Error('课表页面已变化或过大');
      const data = await external(snapshot.html, url);
      this.checkWindow(adapter.id, win, epoch, 'timetable.read');
      return {
        ...readObservation(
          {
            href: snapshot.href,
            title: snapshot.title,
            raw: encodeURIComponent(JSON.stringify(data)),
          },
          'timetable',
          url,
          win.webContents.getURL(),
        ),
        adapterID: adapter.id,
      };
    }
    const script = await fs.readFile(path.join(this.scripts, adapter.parser), 'utf8');
    this.checkWindow(adapter.id, win, epoch, 'timetable.read');
    const observation = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: observationSource(script, 'timetable') },
    ]);
    this.checkWindow(adapter.id, win, epoch, 'timetable.read');
    return {
      ...readObservation(observation, 'timetable', url, win.webContents.getURL()),
      adapterID: adapter.id,
    };
  }
  private closeWindow(id: string) {
    const win = this.windows.get(id);
    this.windows.delete(id);
    if (win && !win.isDestroyed()) {
      win.webContents.stop();
      // Revocation must not leave a school's beforeunload handler holding access open.
      win.destroy();
    }
  }
  private async clearSession(id: string) {
    const isolated = session.fromPartition(this.partition(id));
    await isolated.closeAllConnections();
    await isolated.clearStorageData();
    await isolated.clearCache();
    await isolated.clearAuthCache();
  }
  deactivateAdapter(selector: string): Promise<void> {
    const id = this.adapters.resolve(selector).id;
    const pending = this.deactivating.get(id);
    // Invalidate synchronously before waiting on any restore, observation or cleanup.
    this.epochs.set(id, this.epoch(id) + 1);
    this.inactive.add(id);
    this.closeWindow(id);
    if (pending) return pending;
    let closingLogin: Promise<void> | undefined;
    if (id === loginAdapterID) {
      this.visibleRecovery.cancel();
      const login = this.login;
      if (login) this.loginEnabled = login.state().enabled;
      this.login = undefined;
      closingLogin = login?.close();
      this.storage.cancel();
      this.storageClosed = true;
      this.options.onLoginState?.(this.loginStatus());
    }
    const work = (async () => {
      if (id === loginAdapterID)
        await Promise.allSettled([this.initialization, closingLogin, ...this.loginOperations]);
      await this.clearSession(id);
    })();
    this.deactivating.set(id, work);
    void work.then(
      () => {
        if (this.deactivating.get(id) === work) this.deactivating.delete(id);
      },
      () => {
        if (this.deactivating.get(id) === work) this.deactivating.delete(id);
      },
    );
    return work;
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.closing = (async () => {
      try {
        const results = await Promise.allSettled(
          this.adapters.all().map(async (adapter) => this.deactivateAdapter(adapter.id)),
        );
        const failure = results.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        if (failure) throw failure.reason;
      } finally {
        session
          .fromPartition(this.partition(loginAdapterID))
          .cookies.removeListener('changed', this.cookieChanged);
        for (const [id, handler] of this.downloadHandlers)
          session.fromPartition(this.partition(id)).removeListener('will-download', handler);
        this.downloadHandlers.clear();
      }
    })();
    return this.closing;
  }
}
