import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { app, dialog, Notification, shell, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { swiftNow } from '../../../shared/model.ts';
import { readReminderSettings, validateReminderRule } from '../../../shared/reminders.ts';
import type { ReminderRule, ScheduledReminder } from '../../../shared/reminders.ts';
import {
  ReminderRuntime,
  evaluateReminderPython,
  reminderPythonContext,
} from '../../services/reminders.ts';
import { none, workspaceGuard, type IPCContext, type WorkspaceAccess } from './context.ts';

export function startReminders(
  { getRepository, isUnavailable }: WorkspaceAccess,
  getWindow: () => BrowserWindow,
  openReminders: () => void,
  testRoot?: string,
) {
  const reminderTests = new Map<AbortController, Promise<unknown>>();
  async function cancelReminderTests() {
    for (const controller of reminderTests.keys()) controller.abort();
    await Promise.allSettled([...reminderTests.values()]);
  }
  const activeNotifications = new Set<Notification>();
  async function deliverReminder(value: ScheduledReminder) {
    if (!Notification.isSupported()) throw new Error('当前系统不支持桌面通知');
    if (testRoot) return;
    const workspaceID = getRepository().workspaceID;
    const notification = new Notification({
      title: value.title,
      body: value.body,
      silent: !value.sound,
    });
    activeNotifications.add(notification);
    notification.on('close', () => activeNotifications.delete(notification));
    notification.on('failed', () => activeNotifications.delete(notification));
    notification.on('click', () => {
      if (isUnavailable() || getRepository().workspaceID !== workspaceID) return;
      getWindow()?.show();
      getWindow()?.focus();
      openReminders();
    });
    notification.show();
  }
  async function authorizeReminderScript(rule: ReminderRule) {
    const active = getRepository();
    if (rule.kind !== 'python' || (await reminderRuntime.trusted(rule))) return;
    const result = await dialog.showMessageBox(getWindow(), {
      type: 'question',
      title: '允许运行提醒脚本？',
      message: `允许运行「${rule.name}」的 Python 条件？`,
      detail: `解释器：${rule.pythonExecutable}\n该脚本以当前用户权限运行，可访问文件与网络。每次最多运行 10 秒。仅在你确认此版本源码后，应用才会执行它。`,
      buttons: ['取消', '允许运行'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (result.response !== 1) throw new Error('尚未允许运行此脚本');
    if (active !== getRepository() || isUnavailable())
      throw new Error('资料库已切换或正在关闭，请重试');
    await reminderRuntime.trust(rule);
  }
  const reminderRuntime = new ReminderRuntime({
    repository: getRepository,
    directory: path.join(app.getPath('userData'), 'reminder-runtime'),
    supported: () => Notification.isSupported(),
    canRun: () => !isUnavailable(),
    deliver: deliverReminder,
  });
  const reminderTimer = setInterval(() => {
    if (!isUnavailable()) void reminderRuntime.tick();
  }, 1000);
  reminderTimer.unref();
  function registerIPC({ handle, guarded }: IPCContext) {
    handle('reminderStatus', none, () => reminderRuntime.status());
    handle('saveReminders', z.tuple([z.unknown(), workspaceGuard]), async (input, guard) => {
      const active = getRepository();
      const value = readReminderSettings(input);
      if (active.root !== guard.root || active.revision !== guard.revision)
        throw new Error('资料库已变化，请重新打开规则');
      // Imported libraries do not confer permission to execute their embedded scripts.
      for (const rule of value.rules.filter(
        (rule) => value.enabled && rule.enabled && rule.kind === 'python',
      )) {
        await authorizeReminderScript(rule);
        if (active !== getRepository() || active.root !== guard.root)
          throw new Error('资料库已切换，请重试');
      }
      return guarded(guard, (repo) => repo.saveReminders(value));
    });
    handle('testReminder', none, () =>
      deliverReminder({
        id: 'test-' + randomUUID(),
        ruleID: randomUUID(),
        fireAt: swiftNow(),
        title: 'Teachshell 提醒已就绪',
        body: '这是一条系统测试通知。',
        sound: true,
      }),
    );
    handle('testReminderPython', z.tuple([z.unknown(), workspaceGuard]), async (input, guard) => {
      const active = getRepository(),
        rule = validateReminderRule(input);
      if (active.root !== guard.root || active.revision !== guard.revision)
        throw new Error('资料库已变化，请重新打开规则');
      await authorizeReminderScript(rule);
      if (active !== getRepository() || active.revision !== guard.revision)
        throw new Error('资料库已变化，请重新打开规则');
      if (isUnavailable()) throw new Error('资料库正在切换或关闭');
      const controller = new AbortController();
      const task = evaluateReminderPython(
        rule,
        reminderPythonContext(active.reminderState, Date.now()),
        controller.signal,
      );
      reminderTests.set(controller, task);
      try {
        const result = await task;
        if (active !== getRepository() || isUnavailable())
          throw new Error('资料库已切换或正在关闭');
        return result;
      } finally {
        reminderTests.delete(controller);
      }
    });
    handle('openNotificationSettings', none, () =>
      shell.openExternal(
        process.platform === 'darwin'
          ? 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
          : process.platform === 'win32'
            ? 'ms-settings:notifications'
            : 'settings://notifications',
      ),
    );
  }
  return {
    registerIPC,
    cancelScripts: () =>
      Promise.allSettled([cancelReminderTests(), reminderRuntime.cancelScripts()]),
    stop() {
      clearInterval(reminderTimer);
      return Promise.allSettled([cancelReminderTests(), reminderRuntime.stop()]);
    },
  };
}
