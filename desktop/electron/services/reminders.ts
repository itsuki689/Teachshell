import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  pendingReminders,
  readReminderSettings,
  reminderOccurrences,
  upcomingReminders,
  validateReminderRule,
} from '../../shared/reminders.ts';
import type {
  ReminderRule,
  ReminderPythonResult,
  ReminderSettings,
  ReminderStatus,
  ScheduledReminder,
} from '../../shared/reminders.ts';
import { dateMs } from '../../shared/model.ts';
import type { LibraryState } from '../../shared/model.ts';
import type { Repository } from './storage/repository.ts';
import { atomicWrite } from './storage/atomic.ts';
import { NotificationRejected } from './reminder-delivery.ts';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const reminderScriptIdentity = (rule: ReminderRule) =>
  hash(rule.pythonExecutable + '\n' + rule.pythonSource);
interface History {
  revision: string;
  wasTrue: boolean;
  keys: string[];
  lastSent?: number;
  lastChecked?: number;
}
interface Runtime {
  trusted: string[];
  rules: Record<string, History>;
  sent: Record<string, number>;
  rejected?: Record<string, { at: number; attempts: number; expires: number }>;
}
type ReminderRepository = Pick<Repository, 'root' | 'workspaceID' | 'revision' | 'reminderState'>;
interface ReminderInput {
  workspaceID: string;
  revision: string;
  state: LibraryState;
  settings: ReminderSettings;
}
export function reminderPythonContext(state: LibraryState, now: number, lastSent?: number) {
  return {
    now: new Date(now).toISOString(),
    last_sent: lastSent == null ? null : new Date(lastSent).toISOString(),
    occurrences: reminderOccurrences(state, now - 86400000, now + 7 * 86400000).map((item) => ({
      id: item.id,
      plan_id: item.planID,
      course_id: item.courseID,
      title: item.title,
      starts_at: new Date(item.at).toISOString(),
      location: item.location,
    })),
  };
}
export async function evaluateReminderPython(
  rule: ReminderRule,
  context: unknown,
  signal?: AbortSignal,
): Promise<ReminderPythonResult> {
  validateReminderRule(rule);
  if (rule.kind !== 'python') throw new Error('请选择 Python 条件');
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('脚本检查已取消'));
      return;
    }
    const child = spawn(rule.pythonExecutable, ['-I', '-c', rule.pythonSource], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        TMPDIR: process.env.TMPDIR,
      },
    });
    let output = '',
      error = '',
      bytes = 0,
      finished = false;
    const finish = (failure?: Error, result?: ReminderPythonResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else resolve(result!);
    };
    const hardStop = (failure: Error) => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else if (child.pid)
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          })
            .on('error', () => child.kill('SIGKILL'))
            .unref();
      } catch {
        child.kill('SIGKILL');
      }
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      finish(failure);
    };
    const abort = () => hardStop(new Error('脚本检查已取消'));
    const timer = setTimeout(() => hardStop(new Error('Python 检查超过 10 秒')), 10000);
    signal?.addEventListener('abort', abort, { once: true });
    const collect = (chunk: Buffer, stderr: boolean) => {
      bytes += chunk.length;
      if (bytes > 256000) {
        hardStop(new Error('Python 输出超过 256 KB'));
        return;
      }
      if (stderr) error += chunk.toString();
      else output += chunk.toString();
    };
    child.stdout.on('data', (chunk) => collect(chunk, false));
    child.stderr.on('data', (chunk) => collect(chunk, true));
    child.stdin.on('error', () => {});
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (finished) return;
      if (code !== 0) {
        finish(new Error(error.trim() || `Python 退出码 ${code}`));
        return;
      }
      try {
        const result = JSON.parse(output.trim());
        if (!result || typeof result !== 'object' || typeof result.trigger !== 'boolean')
          throw new Error('stdout 必须输出含 trigger 布尔值的 JSON 对象');
        for (const [key, max] of [
          ['key', 2000],
          ['title', 500],
          ['body', 4000],
        ] as const)
          if (
            result[key] !== undefined &&
            (typeof result[key] !== 'string' || result[key].length > max)
          )
            throw new Error('Python 返回内容无效或过长');
        finish(undefined, {
          trigger: result.trigger,
          key: result.key,
          title: result.title,
          body: result.body,
        });
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    child.stdin.end(JSON.stringify(context));
  });
}

/** Scheduling belongs to the main process, independently of the visible workspace. */
export class ReminderRuntime {
  private runtime: Runtime = { trusted: [], rules: {}, sent: {} };
  private identity = '';
  private input?: ReminderInput;
  private plannedRevision?: string;
  private plannedAt = 0;
  private pending: ScheduledReminder[] = [];
  private statuses: Record<string, string> = {};
  private failure = '';
  private busy?: Promise<void>;
  private controller = new AbortController();
  private pythonWork?: Promise<void>;
  private scriptController?: AbortController;
  private writes: Promise<void> = Promise.resolve();
  private loading?: Promise<void>;
  private options: {
    repository: () => ReminderRepository;
    directory: string;
    supported: () => boolean;
    canRun?: () => boolean;
    archived?: () => boolean;
    deadlinesOnly?: boolean;
    deliver: (value: ScheduledReminder) => Promise<void>;
  };
  constructor(options: ReminderRuntime['options']) {
    this.options = options;
  }
  private file(root: string) {
    return path.join(this.options.directory, hash(root) + '.json');
  }
  private resetSchedule() {
    this.scriptController?.abort();
    this.plannedRevision = undefined;
    this.pending = [];
    this.statuses = {};
    this.failure = '';
  }
  private reminderInput(repo: ReminderRepository) {
    const { workspaceID, revision } = repo;
    if (this.input?.workspaceID === workspaceID && this.input.revision === revision)
      return this.input;
    // Restoring a backup can change the workspace without changing the path or revision.
    if (this.input?.workspaceID !== workspaceID) this.resetSchedule();
    let state = repo.reminderState;
    const settings = readReminderSettings(state.reminders);
    if (this.options.deadlinesOnly) {
      settings.rules = settings.rules.filter((rule) => rule.kind === 'planDeadline');
      state = { ...state, timetableTerms: [], reminders: settings };
    }
    this.input = { workspaceID, revision, state, settings };
    return this.input;
  }
  private async load(root: string) {
    while (this.loading) await this.loading.catch(() => {});
    if (root !== this.options.repository().root) throw new Error('资料库已切换，请重试');
    if (this.identity === root) return;
    const work = this.readRuntime(root);
    this.loading = work;
    try {
      await work;
    } finally {
      if (this.loading === work) this.loading = undefined;
    }
  }
  private async readRuntime(root: string) {
    this.resetSchedule();
    this.identity = '';
    let runtime: Runtime = { trusted: [], rules: {}, sent: {} };
    try {
      const raw = JSON.parse(await fs.readFile(this.file(root), 'utf8'));
      if (!Array.isArray(raw.trusted) || !raw.rules || !raw.sent)
        throw new Error('提醒运行记录格式无效');
      runtime = raw;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (root !== this.options.repository().root) throw new Error('资料库已切换，请重试');
    this.runtime = runtime;
    this.identity = root;
  }
  private async persist() {
    const name = path.basename(this.file(this.identity)),
      data = JSON.stringify(this.runtime);
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(this.options.directory, { recursive: true });
        await atomicWrite(this.options.directory, name, data);
      });
    this.writes = write;
    await write;
  }
  async trusted(rule: ReminderRule) {
    if (this.busy) await this.busy;
    await this.load(this.options.repository().root);
    return this.runtime.trusted.includes(reminderScriptIdentity(rule));
  }
  async trust(rule: ReminderRule) {
    if (this.busy) await this.busy;
    await this.load(this.options.repository().root);
    const id = reminderScriptIdentity(rule);
    if (!this.runtime.trusted.includes(id)) {
      this.runtime.trusted.push(id);
      await this.persist();
    }
  }
  get warning() {
    return this.failure;
  }
  status(): ReminderStatus {
    if (this.options.archived?.())
      return {
        supported: this.options.supported(),
        status: '此学期已归档，提醒已暂停',
        upcoming: [],
        ruleStatus: {},
      };
    const { settings, state } = this.reminderInput(this.options.repository());
    return {
      supported: this.options.supported(),
      status:
        this.failure ||
        (!settings.enabled
          ? '提醒已暂停'
          : this.options.supported()
            ? '应用运行时持续检查；通知显示受系统设置与专注模式影响'
            : '当前系统不支持桌面通知'),
      upcoming: upcomingReminders(state),
      ruleStatus: { ...this.statuses },
    };
  }
  tick(now = Date.now()): Promise<void> {
    if (this.busy) return this.busy;
    this.busy = this.check(now)
      .catch((error) => {
        this.failure = String(error instanceof Error ? error.message : error);
      })
      .finally(() => {
        this.busy = undefined;
      });
    return this.busy;
  }
  private async check(now: number) {
    if (this.options.archived?.()) {
      this.resetSchedule();
      return;
    }
    const repo = this.options.repository(),
      { workspaceID, revision, state, settings } = this.reminderInput(repo);
    await this.load(repo.root);
    const current = () =>
      !this.controller.signal.aborted &&
      this.options.canRun?.() !== false &&
      !this.options.archived?.() &&
      repo === this.options.repository() &&
      repo.workspaceID === workspaceID &&
      repo.revision === revision;
    if (!current()) return;
    if (!settings.enabled || !this.options.supported()) {
      this.scriptController?.abort();
      this.pending = [];
      this.plannedRevision = undefined;
      this.failure = '';
      return;
    }
    // On edits/library switches discard old work before delivering anything.
    if (
      this.plannedRevision !== revision ||
      now - this.plannedAt >= 15000 ||
      now < this.plannedAt
    ) {
      const previous = new Set(this.pending.map((item) => item.id));
      this.pending = pendingReminders(state, now, previous);
      this.plannedAt = now;
      this.plannedRevision = revision;
    }
    for (const item of this.pending) {
      const due = dateMs(item.fireAt);
      if (due > now) continue;
      // Replacing a global rule with an equivalent per-assignment reminder
      // must not notify the same occurrence at the same instant a second time.
      const key =
        item.deadlineAt != null && item.plan
          ? `deadline/${item.plan.planID}/${item.plan.originalDate}/${due}`
          : item.id;
      const sent = this.runtime.sent[key] ?? this.runtime.sent[item.id];
      if (sent != null) {
        // Older journals used the rule ID and kept only the dispatch instant.
        this.runtime.sent[key] = Math.max(sent, item.deadlineAt ?? sent);
        continue;
      }
      const rejected = this.runtime.rejected?.[key];
      if (rejected && (rejected.attempts >= 2 || now - rejected.at < 15000)) continue;
      const missed = due < now - 60000;
      if (missed && (item.deadlineAt == null || item.deadlineAt < now)) continue;
      if (!current()) return;
      // Defer marking as sent until delivery succeeds. A switch or offline
      // volume while checking the background index must not consume an alert.
      try {
        await this.options.deliver(item);
      } catch (error) {
        // A rejected notification must neither consume the sent ID nor prevent
        // simultaneous alerts. Retry once on a later tick, even across a switch.
        if (!(error instanceof NotificationRejected)) throw error;
        this.runtime.rejected ??= {};
        this.runtime.rejected[key] = {
          at: now,
          attempts: (rejected?.attempts ?? 0) + 1,
          expires: Math.max(now, item.deadlineAt ?? now) + 86400000,
        };
        await this.persist();
        if (!current()) return;
        continue;
      }
      if (this.runtime.rejected) delete this.runtime.rejected[key];
      // Keep each deadline through its actual due time plus a day. Repeating
      // minute timers still expire after a day instead of growing for a week.
      this.runtime.sent[key] = Math.max(now, item.deadlineAt ?? now);
      await this.persist();
      if (!current()) return;
    }
    let changed = false;
    const scripts = settings.rules.filter((rule) => rule.enabled && rule.kind === 'python');
    for (const rule of scripts)
      if (!this.runtime.trusted.includes(reminderScriptIdentity(rule)))
        this.statuses[rule.id] = '请编辑并保存，确认允许运行此脚本';
    if (!this.pythonWork) {
      const rule = scripts
        .filter((rule) => this.runtime.trusted.includes(reminderScriptIdentity(rule)))
        .sort(
          (a, b) =>
            (this.runtime.rules[a.id]?.lastChecked ?? 0) -
            (this.runtime.rules[b.id]?.lastChecked ?? 0),
        )
        .find((rule) => {
          const previous = this.runtime.rules[rule.id];
          return (
            !previous ||
            previous.revision !== hash(JSON.stringify(rule)) ||
            previous.lastChecked == null ||
            now - previous.lastChecked >= rule.checkIntervalSeconds * 1000
          );
        });
      if (rule) {
        this.scriptController = new AbortController();
        this.pythonWork = this.checkScript(
          rule,
          state,
          now,
          current,
          this.scriptController.signal,
        ).finally(() => {
          this.pythonWork = undefined;
        });
      }
    }
    const valid = new Set(settings.rules.map((rule) => rule.id));
    for (const id of Object.keys(this.runtime.rules))
      if (!this.options.deadlinesOnly && !valid.has(id)) {
        delete this.runtime.rules[id];
        changed = true;
      }
    for (const [id, time] of Object.entries(this.runtime.sent))
      if (time < now - 86400000) {
        delete this.runtime.sent[id];
        changed = true;
      }
    if (this.runtime.rejected) {
      for (const [id, failure] of Object.entries(this.runtime.rejected)) {
        if (failure.expires <= now) {
          delete this.runtime.rejected[id];
          changed = true;
        }
      }
    }
    if (current() && changed) await this.persist();
    this.failure = '';
  }
  private async checkScript(
    rule: ReminderRule,
    state: LibraryState,
    now: number,
    current: () => boolean,
    signal: AbortSignal,
  ) {
    const revision = hash(JSON.stringify(rule)),
      previous = this.runtime.rules[rule.id];
    const history =
      previous?.revision === revision ? previous : { revision, wasTrue: false, keys: [] };
    history.lastChecked = now;
    this.runtime.rules[rule.id] = history;
    try {
      const result = await evaluateReminderPython(
        rule,
        reminderPythonContext(state, now, history.lastSent),
        signal,
      );
      if (!current()) return;
      const fresh = result.key ? !history.keys.includes(result.key) : !history.wasTrue;
      const ready =
        history.lastSent == null || now - history.lastSent >= rule.cooldownSeconds * 1000;
      history.wasTrue = result.trigger;
      this.statuses[rule.id] = result.trigger ? '条件满足' : '运行成功 · 条件未满足';
      if (result.trigger && fresh && ready) {
        if (history.keys.length >= 10000)
          throw new Error('去重记录已达 10000 条，请编辑规则开始新周期');
        // Do not consume an edge, key or cooldown when the system rejects it.
        history.wasTrue = false;
        await this.options.deliver({
          id: `python-${rule.id}-${now}`,
          ruleID: rule.id,
          fireAt: new Date(now).toISOString(),
          title: result.title || rule.title || rule.name,
          body: result.body || rule.body,
          sound: rule.sound,
        });
        history.wasTrue = true;
        if (result.key) history.keys.push(result.key);
        history.lastSent = now;
        // leaveWorkspace waits for this handoff before another workspace
        // reads the journal, even if the renderer has started switching.
        if (this.runtime.rules[rule.id] === history) await this.persist();
      } else if (current()) await this.persist();
    } catch (error) {
      if (current())
        this.statuses[rule.id] = error instanceof Error ? error.message : String(error);
    }
  }
  async stop() {
    this.controller.abort();
    this.scriptController?.abort();
    await Promise.allSettled([this.busy, this.pythonWork, this.writes]);
  }
  async cancelScripts() {
    this.scriptController?.abort();
    await this.pythonWork;
  }
  async leaveWorkspace() {
    await Promise.allSettled([this.cancelScripts(), this.busy, this.writes]);
    // The same root may be monitored in the background while another library
    // is open. Reload its delivery journal even after a fast round trip.
    this.identity = '';
    this.input = undefined;
    this.resetSchedule();
  }
}
