/** Trusted, bundled bridge. Third-party source runs only in the sandbox's main world. */
import { contextBridge, ipcRenderer } from 'electron';
import type { ExternalActionInput } from '../../../plugin-sdk/external.ts';
import { actionResultText } from '../../../shared/plugin-actions.ts';
import type { PluginPageAppearance } from '../../../shared/plugin-pages.ts';

const argument = (name: string) =>
  process.argv.find((value) => value.startsWith(name))?.slice(name.length);
const token = argument('--teachshell-plugin-token=') ?? '';
const nonce = argument('--teachshell-plugin-nonce=') ?? '';
if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(nonce))
  throw new Error('外部插件启动凭据无效');
const control = 'teachshell:plugin-control:' + token;
const events = 'teachshell:plugin-events:' + token;
const storageChannel = 'teachshell:plugin-storage:' + token;
const pageChannel = 'teachshell:plugin-page-plan:' + token;
const isPage = process.argv.includes('--teachshell-plugin-page');
const maxData = 2 * 1024 * 1024;
const maxStorage = 64 * 1024;
const encoder = new TextEncoder();
let started = false;
let stopping = false;
let registered = false;
let pendingStorage = 0;
let storageCalls = 0;
let rateStarted = Date.now();
let rateCalls = 0;
let implementation:
  | {
      activate: (permissions: readonly string[]) => unknown;
      parse: (input: { html: string; url: string }) => unknown;
      action: (input: ExternalActionInput) => unknown;
      render: (id: string, permissions: readonly string[]) => unknown;
      deactivate: () => unknown;
    }
  | undefined;
const issue = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 512);
function send(value: unknown) {
  const text = JSON.stringify(value);
  if (encoder.encode(text).byteLength > maxData + 4096) throw new Error('插件响应超过配额');
  ipcRenderer.send(events, token, text);
}
function fatal(error: unknown) {
  if (stopping) return;
  stopping = true;
  send({ type: 'fatal', error: issue(error) });
}
function boundedJSON(value: unknown, limit: number) {
  const text = JSON.stringify(value);
  if (typeof text !== 'string' || encoder.encode(text).byteLength > limit)
    throw new Error('插件数据超过配额或不是 JSON');
  return text;
}
async function storage(method: 'get' | 'set' | 'delete', key: unknown, value?: unknown) {
  if (!started || stopping) throw new Error('插件会话已停止');
  if (typeof key !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(key))
    throw new Error('插件存储键无效');
  if (Date.now() - rateStarted >= 1000) {
    rateStarted = Date.now();
    rateCalls = 0;
  }
  if (pendingStorage >= 8 || ++storageCalls > 1024 || ++rateCalls > 64) {
    fatal(new Error('插件存储调用超过配额'));
    throw new Error('插件存储调用超过配额');
  }
  const payload = boundedJSON(
    {
      method,
      key,
      ...(method === 'set' ? { value: JSON.parse(boundedJSON(value, maxStorage)) } : {}),
    },
    maxStorage + 512,
  );
  pendingStorage++;
  try {
    const response: unknown = await ipcRenderer.invoke(storageChannel, token, payload);
    if (stopping) throw new Error('插件会话已停止');
    if (typeof response !== 'string' || encoder.encode(response).byteLength > maxStorage + 1024)
      throw new Error('插件存储响应无效');
    const decoded = JSON.parse(response);
    if (!decoded?.ok)
      throw new Error(
        typeof decoded?.error === 'string' ? decoded.error.slice(0, 512) : '插件存储失败',
      );
    return decoded.value;
  } finally {
    pendingStorage--;
  }
}
let lastGesture = -Infinity;
if (isPage) {
  const gesture = (event: Event) => {
    if (event.isTrusted && !(event instanceof KeyboardEvent && event.repeat))
      lastGesture = performance.now();
  };
  window.addEventListener('click', gesture, true);
  window.addEventListener('keydown', gesture, true);
}
async function createPlan(draft: unknown) {
  if (
    !isPage ||
    !started ||
    stopping ||
    performance.now() - lastGesture > 1200 ||
    !navigator.userActivation.isActive
  )
    throw new Error('请在插件页面中点击或按键创建计划');
  lastGesture = -Infinity;
  const payload = boundedJSON(draft, 16 * 1024);
  const response = await ipcRenderer.invoke(pageChannel, token, payload).catch(() => {
    throw new Error('插件页面已关闭');
  });
  if (stopping) throw new Error('插件页面已关闭');
  if (!response?.ok || typeof response.created !== 'boolean')
    throw new Error(
      typeof response?.error === 'string' ? response.error.slice(0, 512) : '创建计划失败',
    );
  return response.created;
}
function applyAppearance(value: PluginPageAppearance) {
  const root = document.documentElement;
  root.style.setProperty('--teachshell-background', value.background);
  root.style.setProperty('--teachshell-surface', value.surface);
  root.style.setProperty('--teachshell-text', value.text);
  root.style.setProperty('--teachshell-accent', value.accent);
  root.style.colorScheme = value.colorScheme;
  root.dataset.reducedMotion = String(value.reducedMotion);
}
contextBridge.exposeInMainWorld(
  '__teachshellPluginRuntime',
  Object.freeze({
    storage: Object.freeze({
      get: (key: unknown) => storage('get', key),
      set: (key: unknown, value: unknown) => storage('set', key, value).then(() => {}),
      delete: (key: unknown) => storage('delete', key).then(() => {}),
    }),
    ...(isPage ? { plans: Object.freeze({ create: createPlan }) } : {}),
    register: (
      activate: unknown,
      parse: unknown,
      action: unknown,
      render: unknown,
      deactivate: unknown,
    ) => {
      if (
        !started ||
        stopping ||
        registered ||
        typeof activate !== 'function' ||
        typeof parse !== 'function' ||
        typeof action !== 'function' ||
        typeof render !== 'function' ||
        typeof deactivate !== 'function'
      )
        throw new Error('插件实现注册无效');
      registered = true;
      implementation = {
        activate: activate as (permissions: readonly string[]) => unknown,
        parse: parse as (input: { html: string; url: string }) => unknown,
        action: action as (input: ExternalActionInput) => unknown,
        render: render as (id: string, permissions: readonly string[]) => unknown,
        deactivate: deactivate as () => unknown,
      };
    },
    fail: (message: unknown) =>
      fatal(typeof message === 'string' ? message.slice(0, 512) : '插件脚本失败'),
  }),
);
const bootstrap = `(() => {
  'use strict';
  const bridge = globalThis.__teachshellPluginRuntime;
  try {
    const plugin = globalThis.teachshellPlugin;
    if (!plugin || typeof plugin !== 'object') throw new Error('必须导出 globalThis.teachshellPlugin');
    for (const method of ['activate', 'deactivate', 'parseTimetable', 'runAction'])
      if (plugin[method] !== undefined && typeof plugin[method] !== 'function') throw new Error('插件方法无效：' + method);
    const controller = new AbortController();
    const disposers = [];
    const context = Object.freeze({
      signal: controller.signal,
      storage: bridge.storage,
      onDispose(dispose) {
        if (controller.signal.aborted || typeof dispose !== 'function' || disposers.length >= 32) throw new Error('插件清理资源无效或超过配额');
        disposers.push(dispose);
      }
    });
    bridge.register(
      (permissions) => plugin.activate?.(Object.freeze({ ...context, permissions: Object.freeze([...permissions]) })),
      (input) => {
        if (controller.signal.aborted) throw new Error('插件会话已停止');
        if (typeof plugin.parseTimetable !== 'function') throw new Error('插件没有提供课表解析器');
        return plugin.parseTimetable(Object.freeze(input));
      },
      (input) => {
        if (controller.signal.aborted) throw new Error('插件会话已停止');
        if (typeof plugin.runAction !== 'function') throw new Error('插件没有提供操作处理函数');
        return plugin.runAction(input);
      },
      (pageID, permissions) => {
        if (typeof plugin.renderPage !== 'function') throw new Error('插件缺少页面绘制接口');
        return plugin.renderPage(Object.freeze({ pageID, permissions: Object.freeze([...permissions]),
          root: document.body, signal: controller.signal, storage: bridge.storage, plans: bridge.plans }));
      },
      async () => {
        controller.abort();
        let failure;
        try { if (!bridge.plans) await plugin.deactivate?.(); } catch (error) { failure = error; }
        for (const dispose of disposers.reverse()) {
          try { await dispose(); } catch (error) { failure ??= error; }
        }
        if (failure) throw failure;
      }
    );
  } catch (error) { bridge.fail(String(error)); }
})();`;
function script(source: string) {
  const element = document.createElement('script');
  element.nonce = nonce;
  element.textContent = source;
  element.addEventListener('error', () => fatal(new Error('插件脚本加载失败')), { once: true });
  document.documentElement.append(element);
  element.remove();
}
async function handleControl(received: unknown) {
  if (!received || typeof received !== 'object') return;
  const message = received as {
    token?: unknown;
    type?: unknown;
    id?: unknown;
    code?: unknown;
    permissions?: string[];
    pageID?: string;
    appearance?: PluginPageAppearance;
    input?: unknown;
  };
  if (message.token !== token) return;
  if (message.type === 'appearance') {
    if (isPage && started && !stopping && message.appearance) applyAppearance(message.appearance);
    return;
  }
  if (message.type === 'ping') {
    if (!stopping) send({ type: 'pong' });
    return;
  }
  if (typeof message.id !== 'number' || !Number.isSafeInteger(message.id)) return;
  try {
    let result: unknown;
    if (message.type === 'start') {
      if (
        started ||
        typeof message.code !== 'string' ||
        encoder.encode(message.code).byteLength > 512 * 1024
      )
        throw new Error('插件启动请求无效');
      started = true;
      if (isPage && message.appearance) applyAppearance(message.appearance);
      script(`(() => {
        for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'])
          Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
      })();`);
      script(message.code + '\n//# sourceURL=teachshell-external-plugin.js');
      script(bootstrap);
      if (!implementation || stopping) throw new Error('插件实现没有完成注册');
      if (isPage) {
        if (typeof message.pageID !== 'string') throw new Error('插件页面标识无效');
        await implementation.render(message.pageID, message.permissions ?? []);
      } else await implementation.activate(message.permissions ?? []);
    } else if (message.type === 'parse') {
      if (!implementation || stopping) throw new Error('插件未激活');
      const input = message.input as { html?: unknown; url?: unknown };
      if (
        !input ||
        typeof input.html !== 'string' ||
        typeof input.url !== 'string' ||
        encoder.encode(input.html).byteLength > maxData ||
        input.url.length > 3000
      )
        throw new Error('课表页面快照无效或超过配额');
      result = await implementation.parse({ html: input.html, url: input.url });
      if (!result || typeof result !== 'object' || Array.isArray(result))
        throw new Error('课表解析器必须返回 JSON 对象');
      result = JSON.parse(boundedJSON(result, maxData));
    } else if (message.type === 'action') {
      if (!implementation || stopping) throw new Error('插件未激活');
      result = actionResultText(await implementation.action(message.input as ExternalActionInput));
    } else if (message.type === 'deactivate') {
      stopping = true;
      await implementation?.deactivate();
    } else return;
    send({
      type: 'result',
      id: message.id,
      ok: true,
      ...(result === undefined ? {} : { value: result }),
    });
  } catch (error) {
    send({ type: 'result', id: message.id, ok: false, error: issue(error) });
  }
}
ipcRenderer.on(control, (_event, received: unknown) => {
  handleControl(received).catch(fatal);
});
window.addEventListener('error', (event) => fatal(event.message || '插件脚本执行失败'));
window.addEventListener('unhandledrejection', (event) => fatal(event.reason));
window.addEventListener('DOMContentLoaded', () => send({ type: 'ready' }), { once: true });
