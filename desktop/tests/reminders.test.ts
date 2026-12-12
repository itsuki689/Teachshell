import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { emptyLibrary, dateMs, type LibraryState } from '../shared/model.ts';
import {
  defaultReminderRule,
  readReminderSettings,
  reminderOccurrences,
  upcomingReminders,
  validateReminderRule,
} from '../shared/reminders.ts';
import {
  ReminderRuntime,
  evaluateReminderPython,
  reminderScriptIdentity,
} from '../electron/services/reminders.ts';
const id = 'A4F32200-97BA-4DD7-A1CB-000000000001';
const now = Date.parse('2026-11-30T10:00:00+08:00');
const pythonExecutable = execFileSync(
  process.platform === 'win32' ? 'python' : '/usr/bin/python3',
  ['-I', '-c', 'import sys; print(sys.executable)'],
  { encoding: 'utf8' },
).trim();
test('reminder defaults preserve native IDs and validate bounded inputs', () => {
  const { rules } = readReminderSettings(undefined);
  assert.deepEqual(
    rules.map((r) => [r.kind, r.minutesBefore]),
    [
      ['planStart', 30],
      ['planStart', 0],
      ['planDeadline', 30],
    ],
  );
  assert.deepEqual(
    readReminderSettings({ enabled: true, rules: rules.slice(0, 2) }).rules,
    rules.slice(0, 2),
  );
  assert.throws(() => validateReminderRule({ ...defaultReminderRule(id), minutesBefore: 10081 }));
  assert.throws(() => validateReminderRule({ ...defaultReminderRule(id), kind: 'date' }));
  assert.throws(() =>
    readReminderSettings({
      enabled: true,
      rules: [defaultReminderRule(id), defaultReminderRule(id)],
    }),
  );
});
function deadlineLibrary() {
  const state = emptyLibrary();
  state.tasks = [
    {
      id,
      title: '实验报告',
      content: '',
      kind: '作业',
      materialIDs: [],
      startsAt: '2026-11-30T11:00:00+08:00',
      hasExecutionTime: false,
      isAllDay: false,
      deadline: '2026-11-30T20:00:00+08:00',
      deadlineIsAllDay: false,
      showOnCalendar: false,
    },
  ];
  return state;
}
test('deadline-only plans notify independently of starts, calendar visibility and Python input', () => {
  const state = deadlineLibrary(),
    task = state.tasks[0];
  const times = () => upcomingReminders(state, now).map((v) => dateMs(v.fireAt));
  assert.deepEqual(times(), [Date.parse('2026-11-30T19:30:00+08:00')]);
  assert.match(upcomingReminders(state, now)[0].body, /30 分钟后截止/);
  assert.deepEqual(reminderOccurrences(state, now, now + 86400000), []);
  for (const status of ['completedAt', 'cancelledAt', 'archivedAt']) {
    task[status] = '2026-11-30T09:00:00+08:00';
    assert.deepEqual(times(), []);
    delete task[status];
  }
  task.hasExecutionTime = true;
  assert.equal(times().length, 3);
  const rule = {
    ...defaultReminderRule(id),
    kind: 'planDeadline' as const,
    minutesBefore: -10,
    planID: id,
    courseID: id,
  };
  state.reminders = { enabled: true, rules: [rule] };
  assert.deepEqual(times(), []);
  task.courseID = id;
  assert.deepEqual(times(), [Date.parse('2026-11-30T20:10:00+08:00')]);
  task.deadlineIsAllDay = true;
  assert.deepEqual(times(), [Date.parse('2026-12-01T00:09:00+08:00')]);
  rule.planID = 'A4F32200-97BA-4DD7-A1CB-000000000002';
  assert.deepEqual(times(), []);
});
test('weekly deadlines use each edited occurrence once and skip completed exceptions', () => {
  const state = deadlineLibrary(),
    task = state.tasks[0];
  task.repeatRule = { frequency: 'weekly', interval: 1 };
  task.exceptions = [
    { originalDate: task.deadline, deadline: '2026-12-01T12:15:00+08:00' },
    { originalDate: '2026-12-07T20:00:00+08:00', completedAt: '2026-12-07T10:00:00+08:00' },
  ];
  assert.deepEqual(
    upcomingReminders(state, now, 2).map((v) => dateMs(v.fireAt)),
    [Date.parse('2026-12-01T11:45:00+08:00'), Date.parse('2026-12-14T19:30:00+08:00')],
  );
});
test('date reminders skip missed repeats and include far future one-shot dates', () => {
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [
      {
        ...defaultReminderRule(id),
        kind: 'date',
        fireAt: '2026-11-30T09:30:00+08:00',
        repeatMinutes: 30,
      },
    ],
  };
  const values = upcomingReminders(state, now, 2);
  assert.deepEqual(
    values.map((v) => dateMs(v.fireAt)),
    [now + 1800000, now + 3600000],
  );
  state.reminders = {
    enabled: true,
    rules: [{ ...defaultReminderRule(id), kind: 'date', fireAt: '2027-12-01T00:00:00+08:00' }],
  };
  assert.equal(upcomingReminders(state, now).length, 1);
});
test('plan reminders ignore calendar visibility and skip completed/cancelled/archived tasks', () => {
  const state = emptyLibrary();
  state.tasks = [
    {
      id,
      title: '上课',
      content: '',
      kind: '学习',
      materialIDs: [],
      startsAt: '2026-11-30T11:00:00+08:00',
      isAllDay: false,
      showOnCalendar: false,
      hasExecutionTime: true,
      location: 'A101',
    },
  ];
  assert.equal(upcomingReminders(state, now).length, 2);
  assert.match(upcomingReminders(state, now)[0].body, /A101/);
  for (const status of ['completedAt', 'cancelledAt', 'archivedAt']) {
    state.tasks[0][status] = '2026-11-29T00:00:00Z';
    assert.equal(upcomingReminders(state, now).length, 0);
    delete state.tasks[0][status];
  }
});
test('delayed start reminders can include already started plans', () => {
  const state = emptyLibrary();
  state.tasks = [
    {
      id,
      title: '课后',
      content: '',
      kind: '学习',
      materialIDs: [],
      startsAt: '2026-11-30T09:45:00+08:00',
      isAllDay: false,
      showOnCalendar: true,
    },
  ];
  state.reminders = { enabled: true, rules: [{ ...defaultReminderRule(id), minutesBefore: -30 }] };
  assert.equal(dateMs(upcomingReminders(state, now)[0].fireAt), now + 15 * 60000);
});
function reminderRepository(root: string, state: LibraryState) {
  let reads = 0;
  return {
    root,
    workspaceID: randomUUID(),
    revision: 'first',
    get reminderState() {
      reads++;
      return structuredClone(state);
    },
    get reads() {
      return reads;
    },
  };
}
test('rescheduling a deadline after reopening delivers once at the new time across restarts', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-deadline-'));
  const state = deadlineLibrary();
  const repo = reminderRepository(directory, state);
  const delivered: string[] = [];
  const start = () =>
    new ReminderRuntime({
      directory: path.join(directory, 'runtime'),
      repository: () => repo,
      supported: () => true,
      deliver: async (item) => {
        delivered.push(item.id);
      },
    });
  let runtime = start();
  t.after(async () => {
    await runtime.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const first = Date.parse('2026-11-30T19:30:00+08:00');
  await runtime.tick(first - 10000);
  state.tasks[0].completedAt = new Date(first - 5000).toISOString();
  repo.revision = 'complete';
  await runtime.tick(first);
  assert.deepEqual(delivered, []);
  delete state.tasks[0].completedAt;
  state.tasks[0].deadline = new Date(first + 31 * 60000).toISOString();
  repo.revision = 'reopened';
  await runtime.tick(first + 1000);
  await runtime.tick(first + 60000);
  assert.equal(delivered.length, 1);
  await runtime.stop();
  runtime = start();
  await runtime.tick(first + 59000);
  await runtime.tick(first + 60001);
  assert.equal(delivered.length, 1);
});

test('idle ticks and status reuse one reminder projection per revision, even while paused', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-idle-'));
  const state = emptyLibrary();
  const repo = reminderRepository(directory, state);
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async () => {},
  });
  t.after(async () => {
    await runtime.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  // The mock deliberately has neither snapshot() nor the full state getter.
  for (let i = 0; i < 60; i++) await runtime.tick(now + i * 1000);
  assert.match(runtime.status().status, /持续检查/);
  assert.equal(repo.reads, 1);
  state.reminders = { enabled: false, rules: [] };
  repo.revision = 'paused';
  assert.match(runtime.status().status, /暂停/);
  for (let i = 60; i < 80; i++) await runtime.tick(now + i * 1000);
  assert.equal(repo.reads, 2);
  assert.match(runtime.status().status, /暂停/);
});
test('restores and library switches invalidate pending work even for identical revisions', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-switch-'));
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [5, 10, 15].map((seconds, i) => ({
      ...defaultReminderRule(id.slice(0, -1) + (i + 1)),
      kind: 'date',
      fireAt: new Date(now + seconds * 1000).toISOString(),
    })),
  };
  let repo = reminderRepository(path.join(directory, 'first'), state);
  const delivered: number[] = [];
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async (item) => {
      delivered.push(dateMs(item.fireAt));
    },
  });
  t.after(async () => {
    await runtime.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await runtime.tick(now);
  const due = runtime.tick(now + 5001);
  repo.workspaceID = randomUUID();
  await due;
  await runtime.tick(now + 5002);
  assert.equal(repo.reads, 2);
  assert.deepEqual(delivered, []);
  repo = reminderRepository(path.join(directory, 'second'), state);
  await runtime.tick(now + 10001);
  assert.deepEqual(delivered, []);
  await runtime.tick(now + 15001);
  assert.deepEqual(delivered, [now + 15000]);
  assert.equal(repo.reads, 1);
});
test('runtime delivers each due notification once and cancels edited rules', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-runtime-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(id), kind: 'date', fireAt: new Date(now + 5000).toISOString() },
    ],
  };
  const repo = reminderRepository(directory, state);
  const delivered: string[] = [];
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async (item) => {
      delivered.push(item.id);
    },
  });
  t.after(() => runtime.stop());
  await runtime.tick(now);
  await runtime.tick(now + 5001);
  await runtime.tick(now + 5500);
  assert.equal(delivered.length, 1);
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(id), kind: 'date', fireAt: new Date(now + 15000).toISOString() },
    ],
  };
  repo.revision = 'second';
  await runtime.tick(now + 10000);
  state.reminders = { enabled: false, rules: [] };
  repo.revision = 'third';
  await runtime.tick(now + 16000);
  assert.equal(delivered.length, 1);
});
test('Python evaluation receives context, validates output and changed code needs new trust', async () => {
  const rule = {
    ...defaultReminderRule(id),
    pythonExecutable,
    kind: 'python' as const,
    pythonSource:
      'import json,sys\ncontext=json.load(sys.stdin)\nprint(json.dumps({"trigger":context["ready"],"key":"one"}))',
  };
  assert.deepEqual(await evaluateReminderPython(rule, { ready: true }), {
    trigger: true,
    key: 'one',
    title: undefined,
    body: undefined,
  });
  await assert.rejects(() =>
    evaluateReminderPython({ ...rule, pythonSource: 'print("bad output")' }, {}),
  );
  assert.notEqual(
    reminderScriptIdentity(rule),
    reminderScriptIdentity({ ...rule, pythonSource: rule.pythonSource + '\n# changed' }),
  );
});
test('imported Python rules are never executed without local trust', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-trust-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [
      {
        ...defaultReminderRule(id),
        kind: 'python',
        pythonExecutable: '/missing/untrusted-python',
        pythonSource: 'raise Exception("must not run")',
      },
    ],
  };
  const repo = reminderRepository(directory, state);
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async () => {
      throw new Error('must not notify');
    },
  });
  t.after(() => runtime.stop());
  await runtime.tick(now);
  assert.match(runtime.status().ruleStatus[id], /确认允许运行/);
});

async function reminderWaitFor(check: () => boolean | Promise<boolean>, timeout = 2000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() >= deadline)
      throw new Error('Reminder fixture did not reach the expected state');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function reminderWithin<T>(promise: Promise<T>, timeout = 1500): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Reminder control waited for a slow Python rule')),
          timeout,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}
function reminderProcessExists(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

test('an unrelated library revision at the due instant does not drop a pending reminder', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-revision-'));
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(id), kind: 'date', fireAt: new Date(now + 5000).toISOString() },
    ],
  };
  const repo = reminderRepository(directory, state);
  const delivered: string[] = [];
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async (item) => {
      delivered.push(item.id);
    },
  });
  try {
    await runtime.tick(now);
    state.accentColor = '#123456';
    repo.revision = 'unrelated-appearance-edit';
    await runtime.tick(now + 5001);
    await runtime.tick(now + 5500);
    assert.equal(
      delivered.length,
      1,
      'The unchanged due occurrence must be delivered exactly once',
    );
  } finally {
    await runtime.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('a slow Python rule does not block timed delivery or trust queries', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-slow-'));
  const marker = path.join(directory, 'python-started');
  const rule = {
    ...defaultReminderRule(id),
    pythonExecutable,
    kind: 'python' as const,
    pythonSource: `import time\nwith open(${JSON.stringify(marker)}, 'w') as f: f.write('started')\ntime.sleep(30)\nprint('{"trigger": false}')`,
  };
  const state = emptyLibrary();
  state.reminders = {
    enabled: true,
    rules: [
      rule,
      {
        ...defaultReminderRule('A4F32200-97BA-4DD7-A1CB-000000000002'),
        kind: 'date',
        fireAt: new Date(now + 5000).toISOString(),
      },
    ],
  };
  const repo = reminderRepository(directory, state);
  const delivered: string[] = [];
  const runtime = new ReminderRuntime({
    directory: path.join(directory, 'runtime'),
    repository: () => repo,
    supported: () => true,
    deliver: async (item) => {
      delivered.push(item.id);
    },
  });
  try {
    await runtime.trust(rule);
    await reminderWithin(runtime.tick(now));
    await reminderWaitFor(async () => {
      try {
        await fs.access(marker);
        return true;
      } catch {
        return false;
      }
    });
    assert.equal(await reminderWithin(runtime.trusted(rule)), true);
    await reminderWithin(runtime.tick(now + 5001));
    assert.equal(
      delivered.length,
      1,
      'A running condition script cannot delay a due time notification',
    );
  } finally {
    await runtime.stop();
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test(
  'aborting Python kills a SIGTERM-resistant process and its inherited-pipe child',
  { skip: process.platform === 'win32' },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-abort-'));
    const marker = path.join(directory, 'pids.json'),
      childMarker = path.join(directory, 'child-ready');
    const descendant = `import os,signal,time\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nwith open(${JSON.stringify(childMarker)},'w') as f: f.write(str(os.getpid()))\ntime.sleep(30)`;
    const rule = {
      ...defaultReminderRule(id),
      pythonExecutable,
      kind: 'python' as const,
      pythonSource: `import json,os,signal,subprocess,sys,time\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nchild=subprocess.Popen([sys.executable,'-I','-c',${JSON.stringify(descendant)}])\nwhile not os.path.exists(${JSON.stringify(childMarker)}): time.sleep(0.01)\nwith open(${JSON.stringify(marker)},'w') as f: json.dump([os.getpid(),child.pid],f)\ntime.sleep(30)\nprint('{"trigger": false}')`,
    };
    const controller = new AbortController();
    let pids: number[] = [];
    const result = evaluateReminderPython(rule, {}, controller.signal).then(
      () => null,
      (error: unknown) => error,
    );
    try {
      await reminderWaitFor(async () => {
        try {
          pids = JSON.parse(await fs.readFile(marker, 'utf8'));
          return pids.length === 2;
        } catch {
          return false;
        }
      });
      assert.ok(pids.every(reminderProcessExists));
      controller.abort();
      assert.match(String(await reminderWithin(result)), /取消|abort/i);
      await reminderWaitFor(() => pids.every((pid) => !reminderProcessExists(pid)));
    } finally {
      controller.abort();
      for (const pid of pids) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {}
      }
      await result;
      await fs.rm(directory, { recursive: true, force: true });
    }
  },
);
