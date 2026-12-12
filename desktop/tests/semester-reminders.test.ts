import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LibraryEntry } from '../shared/api.ts';
import { dateMs, emptyLibrary, type LibraryState } from '../shared/model.ts';
import { swiftSeconds } from '../shared/plans.ts';
import {
  defaultReminderRule,
  pendingReminders,
  readReminderSettings,
  upcomingReminders,
  type ScheduledReminder,
} from '../shared/reminders.ts';
import { NotificationRejected } from '../electron/services/reminder-delivery.ts';
import { ReminderRuntime } from '../electron/services/reminders.ts';
import { backgroundSemester, SemesterReminders } from '../electron/services/semester-reminders.ts';

const minute = 60_000;
const due = Date.parse('2026-12-12T22:00:00+08:00');
const iso = (time: number) => new Date(time).toISOString();
const id = '3A0727C5-A081-49E2-A943-B060E6C761BD';
function library() {
  const state = emptyLibrary();
  state.tasks = [
    {
      id,
      title: '实验报告',
      kind: '作业',
      assignmentProgress: 'ready',
      content: '',
      materialIDs: [],
      startsAt: iso(due - 30 * minute),
      deadline: iso(due),
      hasExecutionTime: false,
      isAllDay: false,
      showOnCalendar: false,
    },
  ];
  return state;
}

async function setup(t: TestContext, state: LibraryState = library()) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'semester-reminders-'));
  const root = path.join(temp, 'semester');
  const index = path.join(root, 'library.json');
  const directory = path.join(temp, 'runtime');
  const delivered: ScheduledReminder[] = [];
  const owners: string[] = [];
  const entry: LibraryEntry = {
    id: randomUUID(),
    root,
    name: '秋季',
    kind: 'semester',
    currentSemester: true,
  };
  const repo = { root, workspaceID: randomUUID(), revision: 'one', reminderState: state };
  const options = {
    repository: () => repo,
    supported: () => true,
    archived: () => !!entry.archived,
    directory,
    deliver: async (item: ScheduledReminder) => {
      delivered.push(item);
    },
  };
  const foreground = new ReminderRuntime(options);
  const background = new SemesterReminders({
    directory,
    semester: () => backgroundSemester([entry], temp),
    supported: options.supported,
    deliver: async (item, owner) => {
      owners.push(owner.id);
      delivered.push(item);
    },
  });
  t.after(async () => {
    await Promise.all([foreground.stop(), background.suspend()]);
    await fs.rm(temp, { recursive: true, force: true });
  });
  const write = () => fs.writeFile(index, JSON.stringify(state));
  const create = async () => {
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, '.teachshelf-electron.json'), '{"version":1}');
    await write();
  };
  return {
    state,
    entry,
    repo,
    root,
    index,
    options,
    foreground,
    background,
    write,
    create,
    owners,
    delivered,
  };
}

test('a missed advance is delivered once on waking or cold start, with the actual remaining time', async (t) => {
  for (const awake of [true, false]) {
    const { foreground, delivered, options } = await setup(t);
    if (awake) await foreground.tick(due - 31 * minute);
    await foreground.tick(due - 20 * minute);
    await foreground.tick(due - 17 * minute);
    assert.equal(delivered.length, 1);
    assert.match(delivered[0].body, /补提醒.*20 分钟/);
    assert.deepEqual(delivered[0].plan, { planID: id, originalDate: swiftSeconds(iso(due)) });
    assert.equal(delivered[0].deadlineAt, due);
    await foreground.stop();
    const next = new ReminderRuntime(options);
    await next.tick(due - 4 * minute);
    await next.stop();
    assert.equal(delivered.length, 1);
  }
});

test('missed stages collapse per occurrence, future stages remain eligible, and previews stay future-only', async (t) => {
  const state = library();
  state.reminders = {
    enabled: true,
    rules: [60, 30, 5].map((minutesBefore) => ({
      ...defaultReminderRule(randomUUID()),
      kind: 'planDeadline',
      minutesBefore,
    })),
  };
  const { foreground, delivered } = await setup(t, state);
  await foreground.tick(due - 2 * 60 * minute);
  await foreground.tick(due - 10 * minute);
  assert.deepEqual(
    upcomingReminders(state, due - 10 * minute).map((r) => dateMs(r.fireAt)),
    [due - 5 * minute],
  );
  assert.deepEqual(
    delivered.map((r) => dateMs(r.fireAt)),
    [due - 30 * minute],
  );
  await foreground.tick(due - 5 * minute);
  await foreground.tick(due - 3 * minute);
  assert.deepEqual(
    delivered.map((r) => dateMs(r.fireAt)),
    [due - 30 * minute, due - 5 * minute],
  );
});

test('overlapping global and individual rules fire once per stage with or without a scheduler refresh', async (t) => {
  const state = library();
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(randomUUID()), kind: 'planDeadline' },
      { ...defaultReminderRule(randomUUID()), kind: 'planDeadline', planID: id, title: '单项优先' },
      { ...defaultReminderRule(randomUUID()), kind: 'planDeadline', minutesBefore: 5 },
    ],
  };
  const first = due - 30 * minute;
  for (const delay of [1000, 15000]) {
    const { foreground, delivered } = await setup(t, state);
    const before = first - delay;
    assert.equal(upcomingReminders(state, before).length, 2);
    await foreground.tick(before);
    await foreground.tick(first);
    await foreground.tick(first + 16_000);
    assert.deepEqual(
      delivered.map((d) => d.title),
      ['单项优先'],
    );
    await foreground.tick(due - 5 * minute);
    assert.equal(delivered.length, 2);
  }
});

test('a seven-day advance cannot reappear after pruning the journal or crossing several restarts', async (t) => {
  const state = library();
  state.tasks[0].deadlineReminder = 10080;
  const { foreground, options, delivered } = await setup(t, state);
  await foreground.tick(due - 10080 * minute);
  await foreground.tick(due - 2 * minute);
  await foreground.stop();
  const next = new ReminderRuntime(options);
  await next.tick(due - minute);
  await next.stop();
  assert.equal(delivered.length, 1);
});

test('catch-up skips disabled, completed, cancelled, archived, expired, and unrelated time-based reminders', () => {
  for (const patch of [
    { cancelledAt: iso(due) },
    { completedAt: iso(due) },
    { archivedAt: iso(due) },
    { deadlineReminder: 'off' },
  ]) {
    const state = library();
    Object.assign(state.tasks[0], patch);
    assert.deepEqual(pendingReminders(state, due - 10 * minute, new Set()), []);
  }
  const state = library();
  state.tasks[0].hasExecutionTime = true;
  assert.deepEqual(pendingReminders(state, due + minute, new Set()), []);
  state.reminders = { enabled: false, rules: readReminderSettings(undefined).rules };
  assert.deepEqual(pendingReminders(state, due - 10 * minute, new Set()), []);
});

test('a rescheduled deadline keeps its source occurrence for direct navigation', () => {
  const state = library();
  const task = state.tasks[0];
  task.repeatRule = { frequency: 'weekly', interval: 1 };
  task.exceptions = [{ originalDate: iso(due), deadline: iso(due + 60 * minute) }];
  const [first] = pendingReminders(state, due + 45 * minute, new Set());
  assert.equal(first.deadlineAt, due + 60 * minute);
  assert.deepEqual(first.plan, { planID: id, originalDate: swiftSeconds(iso(due)) });
});

test('only the selected, non-archived semester runs in the background and the foreground reloads its journal', async (t) => {
  const { entry, root, foreground, background, delivered, owners, state, create, index } =
    await setup(t);
  assert.equal(backgroundSemester([entry], root), undefined);
  for (const patch of [
    { archived: true },
    { currentSemester: false },
    { kind: 'general' as const },
  ])
    assert.equal(backgroundSemester([{ ...entry, ...patch }], ''), undefined);

  state.tasks[0].hasExecutionTime = true;
  const settings = readReminderSettings(undefined);
  settings.rules.push({
    ...defaultReminderRule(randomUUID()),
    kind: 'date',
    fireAt: iso(due - 30 * minute),
  });
  state.reminders = settings;
  await create();
  const before = await fs.readFile(index, 'utf8');
  await foreground.tick(due - 31 * minute);
  await foreground.leaveWorkspace();
  await background.tick(due - 31 * minute);
  await background.tick(due - 30 * minute);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].deadlineAt, due);
  assert.deepEqual(owners, [entry.id]);
  assert.match(background.status, /秋季/);
  await background.suspend();
  await foreground.tick(due - 10 * minute);
  assert.equal(delivered.length, 1);
  assert.deepEqual((await fs.readdir(root)).sort(), ['.teachshelf-electron.json', 'library.json']);
  assert.equal(await fs.readFile(index, 'utf8'), before);
});

test('archiving immediately suppresses both runtimes, and unarchiving catches up a live assignment', async (t) => {
  const { entry, create, foreground, background, delivered } = await setup(t);
  await create();
  await background.tick(due - 31 * minute);
  entry.archived = true;
  await background.tick(due - 30 * minute);
  await foreground.tick(due - 20 * minute);
  assert.match(foreground.status().status, /已归档/);
  assert.deepEqual(foreground.status().upcoming, []);
  assert.deepEqual(delivered, []);
  entry.archived = false;
  await foreground.tick(due - 10 * minute);
  assert.equal(delivered.length, 1);
});

test('offline or locked sources are left untouched and catch up once available', async (t) => {
  const { root, create, background, delivered } = await setup(t);
  await background.tick(due - 25 * minute);
  assert.match(background.status, /暂时无法/);
  await assert.rejects(fs.stat(root), { code: 'ENOENT' });
  await create();
  const lock = path.join(root, '.desktop-writer.lock');
  await fs.mkdir(lock);
  await background.tick(due - 24 * minute);
  assert.equal(delivered.length, 0);
  await fs.rmdir(lock);
  await background.tick(due - 20 * minute);
  assert.equal(delivered.length, 1);
});

test('last-minute completion, a recovery journal or a replaced index prevents stale background delivery', async (t) => {
  for (const change of ['complete', 'transaction', 'restore', 'missing', 'link']) {
    if (change === 'link' && process.platform === 'win32') continue;
    const { root, index, create, state, write, background, delivered } = await setup(t);
    await create();
    await background.tick(due - 30 * minute - 1000);
    if (change === 'complete') {
      state.tasks[0].completedAt = iso(due - 30 * minute);
      await write();
    } else if (change === 'transaction' || change === 'restore') {
      await fs.writeFile(path.join(root, '.desktop-' + change + '.json'), '{}');
    } else {
      await fs.rename(index, index + '.old');
      if (change === 'link') await fs.symlink(index + '.old', index);
    }
    await background.tick(due - 30 * minute);
    await background.tick(due - 25 * minute);
    assert.equal(delivered.length, 0, change);
  }
});

test('a late disk response from a deselected semester cannot send a notification', async (t) => {
  const { entry, create, background, delivered } = await setup(t);
  await create();
  const tick = background.tick(due - 20 * minute);
  entry.currentSemester = false;
  await tick;
  assert.equal(delivered.length, 0);
});

test('switching to another semester with identical task IDs does not suppress its own alert', async (t) => {
  const { root, entry, background, delivered, create, owners } = await setup(t);
  await create();
  await background.tick(due - 15 * minute);
  const nextRoot = root + '-second';
  await fs.cp(root, nextRoot, { recursive: true });
  const firstID = entry.id;
  entry.id = randomUUID();
  entry.root = nextRoot;
  await background.tick(due - 10 * minute);
  assert.equal(delivered.length, 2);
  assert.deepEqual(owners, [firstID, entry.id]);
});

test('even a locally trusted rule cannot run from a background semester or lose its history', async (t) => {
  const { state, create, foreground, background, options, delivered } = await setup(t);
  const script = {
    ...defaultReminderRule(randomUUID().toUpperCase()),
    kind: 'python' as const,
    pythonExecutable: process.execPath,
    pythonSource: 'print("{}")',
  };
  state.reminders = { enabled: true, rules: [...readReminderSettings(undefined).rules, script] };
  await create();
  await foreground.trust(script);
  await foreground.leaveWorkspace();
  const [name] = await fs.readdir(options.directory);
  const file = path.join(options.directory, name);
  const journal = JSON.parse(await fs.readFile(file, 'utf8'));
  journal.rules[script.id] = {
    revision: 'prior',
    wasTrue: false,
    keys: ['previous'],
    lastChecked: 1,
  };
  await fs.writeFile(file, JSON.stringify(journal));
  await background.tick(due - 10 * minute);
  await background.suspend();
  const after = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(after.rules, journal.rules);
  assert.deepEqual(after.trusted, journal.trusted);
  assert.equal(delivered.length, 1);
});

test('a failed handoff can be retried on the next tick before consuming the sent ID', async (t) => {
  const { options } = await setup(t);
  let calls = 0;
  const runtime = new ReminderRuntime({
    ...options,
    deliver: async () => {
      if (++calls === 1) throw new Error('temporarily unavailable');
    },
  });
  t.after(() => runtime.stop());
  await runtime.tick(due - 10 * minute);
  assert.match(runtime.warning, /temporarily unavailable/);
  await runtime.tick(due - 9 * minute);
  await runtime.tick(due - 8 * minute);
  assert.equal(calls, 2);
  assert.equal(runtime.warning, '');
});

test('archiving a foreground library aborts an already-running condition script', async (t) => {
  const { state, entry, foreground, options, delivered } = await setup(t);
  const marker = path.join(options.directory, 'started');
  const rule = {
    ...defaultReminderRule(randomUUID().toUpperCase()),
    kind: 'python' as const,
    pythonExecutable: execFileSync(
      process.platform === 'win32' ? 'python' : '/usr/bin/python3',
      ['-I', '-c', 'import sys; print(sys.executable)'],
      { encoding: 'utf8' },
    ).trim(),
    pythonSource: `import os,time
with open(${JSON.stringify(marker)}, 'w') as file: file.write(str(os.getpid()))
time.sleep(30)
print('{"trigger":true}')`,
  };
  state.reminders = { enabled: true, rules: [rule] };
  await foreground.trust(rule);
  await foreground.tick(due - minute);
  const timeout = Date.now() + 4000;
  let pid = 0;
  while (!pid && Date.now() < timeout) {
    pid = Number(await fs.readFile(marker, 'utf8').catch(() => ''));
    if (!pid) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(pid > 0);
  entry.archived = true;
  await foreground.tick(due - minute + 1000);
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') break;
      throw error;
    }
    if (Date.now() > timeout) assert.fail('archiving must stop a Python check before its timeout');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(delivered, []);
});

test('a wake during a library switch catches up the rescheduled weekly assignment once, skips the submitted week and retains the next week', async (t) => {
  const state = library();
  const week = 7 * 86400000;
  const task = state.tasks[0];
  task.repeatRule = { frequency: 'weekly', interval: 1 };
  task.exceptions = [
    { originalDate: iso(due), deadline: iso(due + 60 * minute), assignmentProgress: 'ready' },
    { originalDate: iso(due + week), completedAt: iso(due + week - 60 * minute) },
  ];
  const { create, foreground, background, delivered, owners, entry } = await setup(t, state);
  await create();
  await foreground.tick(due + 29 * minute);
  await foreground.leaveWorkspace();
  await background.tick(due + 51 * minute);
  assert.deepEqual(owners, [entry.id]);
  assert.match(delivered[0].body, /补提醒.*9 分钟/);
  await background.suspend();
  await foreground.tick(due + 54 * minute);
  await foreground.tick(due + week - 15 * minute);
  await foreground.tick(due + 2 * week - 15 * minute);
  assert.deepEqual(
    delivered.map((row) => row.plan?.originalDate),
    [swiftSeconds(iso(due)), swiftSeconds(iso(due + 2 * week))],
  );
});

test('a native failure does not block simultaneous alerts and gets just one retry after a restart', async (t) => {
  const state = library();
  state.tasks.push({ ...state.tasks[0], id: randomUUID().toUpperCase(), title: '第二项作业' });
  const { options } = await setup(t, state);
  let rejected = 0,
    accepted = 0;
  const start = () =>
    new ReminderRuntime({
      ...options,
      deliver: async (item) => {
        if (item.plan?.planID === id) {
          rejected++;
          throw new NotificationRejected('不可用');
        }
        accepted++;
      },
    });
  let runtime = start();
  const fire = due - 30 * minute;
  await runtime.tick(fire);
  await runtime.tick(fire + 1000);
  await runtime.stop();
  assert.equal(rejected, 1);
  assert.equal(accepted, 1);
  runtime = start();
  await runtime.tick(fire + 11000);
  assert.equal(rejected, 1);
  await runtime.tick(fire + 16000);
  await runtime.tick(fire + 56000);
  await runtime.stop();
  assert.equal(rejected, 2);
  assert.equal(accepted, 1);
});

test('changing the rule that owns an already-fired deadline stage does not send it again', async (t) => {
  const { foreground, delivered, state, repo } = await setup(t);
  await foreground.tick(due - 30 * minute);
  state.tasks[0].deadlineReminder = 30;
  repo.revision = 'individual';
  await foreground.tick(due - 26 * minute);
  assert.equal(delivered.length, 1);
  state.tasks[0].deadlineReminder = 15;
  repo.revision = 'second-stage';
  await foreground.tick(due - 15 * minute);
  assert.equal(delivered.length, 2);
});
