import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeExternal, safePath } from '../filesystem/paths.ts';
import { definePlugin, validatePluginPolicy } from '../../../plugin-sdk/index.ts';
import type { PluginContext, PluginDefinition } from '../../../plugin-sdk/index.ts';
import type {
  JsonValue,
  PluginManifest,
  PluginPermission,
  PluginPolicy,
  PluginView,
  PluginStatus,
} from '../../../shared/plugins.ts';

/** An in-memory capability: host identity and object identity prevent replay or cross-workspace use. */
export interface PluginLease {
  readonly pluginID: string;
  readonly workspaceID: string;
  readonly hostID: string;
  readonly epoch: number;
}
export interface PluginHostOptions {
  directory: string;
  workspaceID: string;
  definitions: readonly PluginDefinition[];
  onInvalidate?: (id: string) => void | Promise<void>;
  onChanged?: () => void;
  lifecycleTimeoutMs?: number;
}
interface Disposable {
  run: () => void | Promise<void>;
  done: boolean;
  promise?: Promise<void>;
}
interface Session {
  lease: PluginLease;
  controller: AbortController;
  disposers: Disposable[];
  activation?: Promise<void>;
  retirement?: Promise<void>;
  deactivated: boolean;
}
interface Entry {
  definition: PluginDefinition;
  policy: PluginPolicy;
  status: PluginStatus;
  error?: string;
  epoch: number;
  session?: Session;
  pending: Set<Promise<unknown>>;
  storageQueue: Promise<unknown>;
}
type Stored = { version: 1; plugins: Record<string, unknown>; [key: string]: unknown };
const maxConfiguration = 1024 * 1024;
const maxValue = 64 * 1024;
const maxNamespace = 256 * 1024;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function ownValue(values: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(values, key) ? values[key] : undefined;
}
function savedPolicy(value: unknown, manifest: PluginManifest): PluginPolicy {
  if (
    !object(value) ||
    typeof value.enabled !== 'boolean' ||
    !Array.isArray(value.permissions) ||
    !Array.isArray(value.hosts) ||
    value.permissions.length > 64 ||
    value.hosts.length > 64 ||
    value.permissions.some((p) => typeof p !== 'string') ||
    value.hosts.some((h) => typeof h !== 'string')
  )
    throw new Error('插件权限配置损坏，原文件已保留');
  return validatePluginPolicy(
    {
      enabled: value.enabled,
      permissions: value.permissions.filter((p) =>
        manifest.permissions.includes(p as PluginPermission),
      ),
      hosts: value.hosts.filter((h) => manifest.allowedHosts.includes(h)),
    },
    manifest,
  );
}
function validateKey(key: string) {
  if (
    typeof key !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(key) ||
    ['__proto__', 'constructor', 'prototype'].includes(key)
  )
    throw new Error('插件存储键无效');
}
function jsonText(value: unknown, maxBytes: number): string {
  const seen = new Set<object>();
  let nodes = 0;
  function visit(item: unknown, depth: number) {
    if (++nodes > 20000 || depth > 25) throw new Error('插件存储数据过深或过大');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || seen.has(item))
      throw new Error('插件存储仅支持 JSON 数据');
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))
      throw new Error('插件存储仅支持 JSON 数据');
    seen.add(item);
    for (const child of Object.values(item)) visit(child, depth + 1);
    seen.delete(item);
  }
  visit(value, 0);
  const result = JSON.stringify(value);
  if (Buffer.byteLength(result) > maxBytes) throw new Error('插件存储配额不足');
  return result;
}

/** Trusted built-in code only. All exposed operations are checked again at their commit boundary. */
export class PluginHost {
  private readonly options: PluginHostOptions;
  private readonly hostID = randomUUID();
  private readonly entries = new Map<string, Entry>();
  private directory = '';
  private stored: Stored = { version: 1, plugins: {} };
  private changes: Promise<unknown> = Promise.resolve();
  private closed = false;
  private closing?: Promise<void>;

  private constructor(options: PluginHostOptions) {
    if (!options.workspaceID || !path.isAbsolute(options.directory))
      throw new Error('插件宿主范围无效');
    if (
      options.lifecycleTimeoutMs !== undefined &&
      (!Number.isFinite(options.lifecycleTimeoutMs) || options.lifecycleTimeoutMs < 1)
    )
      throw new Error('插件生命周期超时无效');
    this.options = options;
    for (const raw of options.definitions) {
      const definition = definePlugin(raw);
      if (this.entries.has(definition.manifest.id)) throw new Error('插件 ID 重复');
      this.entries.set(definition.manifest.id, {
        definition,
        policy: { enabled: false, permissions: [], hosts: [] },
        status: 'disabled',
        epoch: 0,
        pending: new Set(),
        storageQueue: Promise.resolve(),
      });
    }
  }

  static async open(options: PluginHostOptions): Promise<PluginHost> {
    const host = new PluginHost(options);
    host.directory = await safeExternal(options.directory, true);
    await fs.mkdir(host.directory, { recursive: true, mode: 0o700 });
    await safeExternal(host.directory);
    if (!(await fs.lstat(host.directory)).isDirectory()) throw new Error('插件配置位置不是目录');
    const saved = await host.readJSON('policies.json', maxConfiguration);
    if (saved !== undefined) {
      if (!object(saved) || saved.version !== 1 || !object(saved.plugins))
        throw new Error('插件配置格式不支持，原文件已保留');
      host.stored = saved as Stored;
    }
    let changed = saved === undefined;
    for (const [id, entry] of host.entries) {
      const old = ownValue(host.stored.plugins, id);
      if (old === undefined) {
        entry.policy = entry.definition.defaultPolicy
          ? validatePluginPolicy(entry.definition.defaultPolicy, entry.definition.manifest)
          : { enabled: false, permissions: [], hosts: [] };
        host.stored.plugins[id] = { ...entry.policy };
        changed = true;
      } else {
        // A removed capability stays revoked if a later upgrade declares it again.
        entry.policy = savedPolicy(old, entry.definition.manifest);
        const next = { ...(old as Record<string, unknown>), ...entry.policy };
        if (JSON.stringify(next) !== JSON.stringify(old)) changed = true;
        host.stored.plugins[id] = next;
      }
      entry.status = entry.policy.enabled ? 'inactive' : 'disabled';
    }
    if (changed) await host.writeJSON('policies.json', host.stored, maxConfiguration);
    return host;
  }

  list(): PluginView[] {
    return [...this.entries.values()].map((entry) => ({
      manifest: structuredClone(entry.definition.manifest),
      ...structuredClone(entry.policy),
      status: entry.status,
      ...(entry.error ? { error: entry.error } : {}),
    }));
  }
  private entry(id: string) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('未注册的插件');
    return entry;
  }
  private notify() {
    try {
      this.options.onChanged?.();
    } catch {
      /* Observers cannot change committed policy. */
    }
  }
  private assertOpen() {
    if (this.closed) throw new Error('插件宿主已关闭，请在当前资料库重新操作');
  }
  check(id: string, permission: PluginPermission, rawURL?: string): void {
    this.assertOpen();
    const entry = this.entry(id);
    if (!entry.policy.enabled) throw new Error('插件已停用');
    if (entry.status === 'deactivating') throw new Error('插件正在停止，请稍候');
    if (entry.status === 'error')
      throw new Error('插件运行失败，请重试：' + (entry.error ?? '未知错误'));
    if (
      !entry.definition.manifest.permissions.includes(permission) ||
      !entry.policy.permissions.includes(permission)
    )
      throw new Error('插件权限未授权：' + permission);
    if (rawURL !== undefined) {
      const url = new URL(rawURL);
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        (url.port && url.port !== '443') ||
        !entry.definition.manifest.allowedHosts.includes(url.hostname) ||
        !entry.policy.hosts.includes(url.hostname)
      )
        throw new Error('插件未获授权访问此 HTTPS 域名');
    }
  }
  assertLease(lease: PluginLease, permission?: PluginPermission, url?: string): void {
    this.assertOpen();
    const entry = this.entry(lease.pluginID);
    if (
      lease.hostID !== this.hostID ||
      lease.workspaceID !== this.options.workspaceID ||
      lease.epoch !== entry.epoch ||
      entry.session?.lease !== lease ||
      entry.session.controller.signal.aborted ||
      !entry.policy.enabled ||
      !['active', 'activating'].includes(entry.status)
    )
      throw new Error('插件操作已失效，请重新操作');
    if (permission) this.check(lease.pluginID, permission, url);
  }
  private track<T>(entry: Entry, promise: Promise<T>): Promise<T> {
    entry.pending.add(promise);
    void promise.then(
      () => entry.pending.delete(promise),
      () => entry.pending.delete(promise),
    );
    return promise;
  }
  private async bounded<T>(
    promise: Promise<T>,
    label: string,
    milliseconds = this.options.lifecycleTimeoutMs ?? 10000,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(label + '超时；插件仍有未完成任务')),
            Math.max(1, milliseconds),
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private invalidate(entry: Entry): Promise<void> {
    ++entry.epoch;
    entry.session?.controller.abort();
    entry.status = 'deactivating';
    this.notify();
    let hook: Promise<void>;
    try {
      hook = Promise.resolve(this.options.onInvalidate?.(entry.definition.manifest.id));
    } catch (error) {
      hook = Promise.reject(error);
    }
    return this.track(entry, hook);
  }
  private retire(entry: Entry, hook: Promise<void>, retry = false): Promise<void> {
    const session = entry.session;
    if (retry && session && [...entry.pending].every((pending) => pending === hook)) {
      session.retirement = undefined;
      for (const dispose of session.disposers) if (!dispose.done) dispose.promise = undefined;
    }
    if (!session?.retirement) {
      const work = (async () => {
        const deadline = Date.now() + (this.options.lifecycleTimeoutMs ?? 10000);
        const failures: unknown[] = [];
        const settle = async (promise: Promise<unknown>) => {
          try {
            await this.bounded(promise, '插件停止', deadline - Date.now());
          } catch (error) {
            failures.push(error);
          }
        };
        await settle(hook);
        if (session) {
          if (!session.deactivated) {
            const done = this.track(
              entry,
              Promise.resolve()
                .then(() => entry.definition.deactivate?.())
                .then(() => {
                  session.deactivated = true;
                }),
            );
            await settle(done);
          }
          for (const dispose of [...session.disposers].reverse()) {
            if (dispose.done) continue;
            await settle(this.dispose(entry, dispose));
          }
        }
        // Track actual actions, not abort races: a write that passed its commit check must settle.
        while (entry.pending.size && Date.now() < deadline)
          await settle(Promise.allSettled([...entry.pending]));
        if (entry.pending.size) failures.push(new Error('插件停止超时；仍有未完成任务'));
        // Disposers registered by a late activation are run immediately, and failures remain visible.
        if (session && !entry.pending.size) {
          for (const result of await Promise.allSettled(
            session.disposers.flatMap((d) => (d.promise ? [d.promise] : [])),
          ))
            if (result.status === 'rejected') failures.push(result.reason);
        }
        if (failures.length) throw new Error([...new Set(failures.map(errorText))].join('；'));
      })();
      const retirement = work;
      if (session) session.retirement = retirement;
      return retirement.then(() => {
        if (entry.session === session) entry.session = undefined;
      });
    }
    return this.bounded(
      Promise.all([session.retirement, hook]).then(() => {}),
      '插件停止',
    );
  }
  private dispose(entry: Entry, disposable: Disposable): Promise<void> {
    return (disposable.promise ??= this.track(
      entry,
      Promise.resolve()
        .then(disposable.run)
        .then(() => {
          disposable.done = true;
        }),
    ));
  }
  private async activate(entry: Entry): Promise<PluginLease> {
    this.assertOpen();
    if (entry.status === 'active' && entry.session) return entry.session.lease;
    if (entry.status === 'activating' && entry.session?.activation) {
      await entry.session.activation;
      if (!entry.session) throw new Error('插件操作已失效，请重新操作');
      return entry.session.lease;
    }
    if (entry.status !== 'inactive') throw new Error('插件不可激活，请检查权限或重试');
    const session: Session = {
      lease: Object.freeze({
        pluginID: entry.definition.manifest.id,
        workspaceID: this.options.workspaceID,
        hostID: this.hostID,
        epoch: ++entry.epoch,
      }),
      controller: new AbortController(),
      disposers: [],
      deactivated: false,
    };
    entry.session = session;
    entry.status = 'activating';
    entry.error = undefined;
    this.notify();
    const context: PluginContext = Object.freeze({
      permissions: Object.freeze([...entry.policy.permissions]),
      signal: session.controller.signal,
      storage: Object.freeze({
        get: (key: string) => this.storage(entry, session.lease, 'get', key),
        set: (key: string, value: JsonValue) =>
          this.storage(entry, session.lease, 'set', key, value).then(() => {}),
        delete: (key: string) => this.storage(entry, session.lease, 'delete', key).then(() => {}),
      }),
      onDispose: (run: () => void | Promise<void>) => {
        if (typeof run !== 'function') throw new Error('插件清理函数无效');
        if (session.disposers.length >= 100) throw new Error('插件清理资源数量超限');
        const dispose: Disposable = { run, done: false };
        session.disposers.push(dispose);
        if (session.controller.signal.aborted) void this.dispose(entry, dispose);
      },
    });
    const work = this.track(
      entry,
      Promise.resolve().then(() => {
        this.assertLease(session.lease);
        return entry.definition.activate?.(context);
      }),
    );
    session.activation = this.bounded(work, '插件启动')
      .then(() => {
        this.assertLease(session.lease);
        entry.status = 'active';
        this.notify();
      })
      .catch(async (error) => {
        if (entry.session === session && entry.epoch === session.lease.epoch && !this.closed) {
          const hook = this.invalidate(entry);
          let message = errorText(error);
          try {
            await this.retire(entry, hook);
          } catch (cleanupError) {
            message += '；' + errorText(cleanupError);
          }
          entry.status = 'error';
          entry.error = message;
          this.notify();
        }
        throw error;
      });
    await session.activation;
    this.assertLease(session.lease);
    return session.lease;
  }
  async run<T>(
    id: string,
    permission: PluginPermission,
    action: (lease: PluginLease) => Promise<T>,
    url?: string,
  ): Promise<T> {
    this.check(id, permission, url);
    const entry = this.entry(id),
      lease = await this.activate(entry);
    this.assertLease(lease, permission, url);
    const work = this.track(
      entry,
      Promise.resolve().then(() => {
        this.assertLease(lease, permission, url);
        return action(lease);
      }),
    );
    const result = await work;
    this.assertLease(lease, permission, url);
    return result;
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.changes.then(action);
    this.changes = next.catch(() => {});
    return next;
  }
  /** Trusted runtime supervision only; never exposed directly to plugin IPC. */
  async revokeRetainedPolicy(id: string): Promise<void> {
    this.assertOpen();
    if (!/^[a-z][a-z0-9-]{1,79}$/.test(id)) throw new Error('插件 ID 无效');
    if (this.entries.has(id)) {
      await this.setPolicy(id, { enabled: false, permissions: [], hosts: [] });
      return;
    }
    await this.serial(async () => {
      const previous = ownValue(this.stored.plugins, id);
      const stored = {
        ...this.stored,
        plugins: {
          ...this.stored.plugins,
          [id]: {
            ...(object(previous) ? previous : {}),
            enabled: false,
            permissions: [],
            hosts: [],
          },
        },
      };
      await this.writeJSON('policies.json', stored, maxConfiguration);
      this.stored = stored;
    });
  }
  /** Trusted runtime supervision only; never exposed directly to plugin IPC. */
  reportFailure(id: string, error: unknown): Promise<void> {
    if (this.closed) return Promise.resolve();
    const entry = this.entry(id),
      hook = this.invalidate(entry),
      epoch = entry.epoch;
    return this.serial(async () => {
      let message = errorText(error);
      try {
        await this.retire(entry, hook);
      } catch (cleanup) {
        message += '；' + errorText(cleanup);
      }
      if (entry.epoch === epoch && !this.closed) {
        entry.status = 'error';
        entry.error = message.slice(0, 2000);
        this.notify();
      }
    });
  }
  private async persistPolicy(entry: Entry, policy: PluginPolicy): Promise<void> {
    const id = entry.definition.manifest.id,
      prior = ownValue(this.stored.plugins, id);
    const stored = {
      ...this.stored,
      plugins: { ...this.stored.plugins, [id]: { ...(object(prior) ? prior : {}), ...policy } },
    };
    try {
      await this.writeJSON('policies.json', stored, maxConfiguration);
      this.stored = stored;
    } catch (error) {
      // rename may have succeeded before directory fsync failed. Reconcile against actual bytes,
      // never against a previous setPolicy call that may itself still have been uncommitted.
      try {
        const actual = await this.readJSON('policies.json', maxConfiguration);
        if (object(actual) && actual.version === 1 && object(actual.plugins)) {
          savedPolicy(ownValue(actual.plugins, id), entry.definition.manifest);
          this.stored = actual as Stored;
        }
      } catch {
        /* Keep the last verified record and fail closed until a successful retry. */
      }
      throw error;
    }
  }
  setPolicy(id: string, input: PluginPolicy): Promise<PluginView[]> {
    this.assertOpen();
    const entry = this.entry(id),
      policy = validatePluginPolicy(input, entry.definition.manifest);
    if (JSON.stringify(policy) === JSON.stringify(entry.policy))
      return this.changes.then(() => {
        if (entry.status === 'error') throw new Error(entry.error ?? '插件设置未完成');
        return this.list();
      });
    entry.policy = policy;
    const hook = this.invalidate(entry),
      epoch = entry.epoch;
    return this.serial(async () => {
      let failure: unknown,
        persisted = false;
      try {
        await this.persistPolicy(entry, policy);
        persisted = true;
      } catch (error) {
        failure = error;
      }
      try {
        await this.retire(entry, hook);
      } catch (error) {
        failure ??= error;
      }
      if (entry.epoch === epoch && !this.closed) {
        if (!persisted)
          entry.policy = savedPolicy(ownValue(this.stored.plugins, id), entry.definition.manifest);
        entry.status = failure ? 'error' : policy.enabled ? 'inactive' : 'disabled';
        entry.error = failure ? errorText(failure) : undefined;
        this.notify();
      }
      if (failure) throw failure;
      return this.list();
    });
  }
  retry(id: string): Promise<PluginView[]> {
    this.assertOpen();
    const entry = this.entry(id),
      policy = structuredClone(entry.policy),
      hook = this.invalidate(entry),
      epoch = entry.epoch;
    return this.serial(async () => {
      let failure: unknown;
      try {
        // A recovery is not healthy until the displayed policy is durably saved again.
        await this.persistPolicy(entry, policy);
      } catch (error) {
        failure = error;
      }
      try {
        await this.retire(entry, hook, true);
      } catch (error) {
        failure ??= error;
      }
      try {
        if (failure) throw failure;
        if (entry.epoch === epoch && !this.closed) {
          entry.status = entry.policy.enabled ? 'inactive' : 'disabled';
          entry.error = undefined;
          this.notify();
          if (entry.policy.enabled) await this.activate(entry);
        }
        return this.list();
      } catch (error) {
        if (entry.epoch === epoch && !this.closed) {
          entry.policy = savedPolicy(ownValue(this.stored.plugins, id), entry.definition.manifest);
          entry.status = 'error';
          entry.error = errorText(error);
          this.notify();
        }
        throw error;
      }
    });
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    const closing = [...this.entries.values()].map((entry) => ({
      entry,
      hook: this.invalidate(entry),
    }));
    this.closing = (async () => {
      await this.changes;
      const results = await Promise.allSettled(
        closing.map(async ({ entry, hook }) => {
          try {
            await this.retire(entry, hook);
            entry.status = 'disabled';
          } catch (error) {
            entry.status = 'error';
            entry.error = errorText(error);
            throw error;
          }
        }),
      );
      this.notify();
      const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failure) throw failure.reason;
    })();
    return this.closing;
  }
  private storage(
    entry: Entry,
    lease: PluginLease,
    method: 'get' | 'set' | 'delete',
    key: string,
    value?: JsonValue,
  ): Promise<JsonValue | undefined> {
    validateKey(key);
    this.assertLease(lease, 'storage');
    const encoded = method === 'set' ? jsonText(value, maxValue) : undefined;
    const work = entry.storageQueue.then(async () => {
      this.assertLease(lease, 'storage');
      const name = 'storage-' + lease.pluginID + '.json';
      const saved = await this.readJSON(name, maxNamespace);
      this.assertLease(lease, 'storage');
      if (saved !== undefined && !object(saved)) throw new Error('插件存储格式损坏，原文件已保留');
      const namespace = saved ?? {};
      if (method === 'get') {
        const found = Object.hasOwn(namespace, key) ? namespace[key] : undefined;
        if (found === undefined) return undefined;
        return JSON.parse(jsonText(found, maxValue)) as JsonValue;
      }
      const next = { ...namespace };
      if (method === 'set') next[key] = JSON.parse(encoded!);
      else delete next[key];
      if (Object.keys(next).length > 128) throw new Error('插件存储键数量超限');
      await this.writeJSON(name, next, maxNamespace, () => this.assertLease(lease, 'storage'));
      this.assertLease(lease, 'storage');
      return undefined;
    });
    entry.storageQueue = work.catch(() => {});
    return this.track(entry, work);
  }
  private async readJSON(name: string, maxBytes: number): Promise<unknown | undefined> {
    await safeExternal(this.directory);
    const file = await safePath(this.directory, name, true);
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > maxBytes) throw new Error('插件配置文件类型无效或过大');
      const bytes = await fs.readFile(file, 'utf8');
      if (Buffer.byteLength(bytes) > maxBytes) throw new Error('插件配置文件过大');
      return JSON.parse(bytes);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }
  private async writeJSON(
    name: string,
    value: unknown,
    maxBytes: number,
    guard?: () => void,
  ): Promise<void> {
    const data = jsonText(value, maxBytes - 1) + '\n';
    await safeExternal(this.directory);
    const target = await safePath(this.directory, name, true);
    const temp = await safePath(this.directory, '.plugin-' + randomUUID() + '.tmp', true);
    try {
      const handle = await fs.open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await safeExternal(this.directory);
      await safePath(this.directory, name, true);
      guard?.();
      await fs.rename(temp, target);
      if (process.platform !== 'win32') {
        const directory = await fs.open(this.directory, 'r');
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      }
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
}
