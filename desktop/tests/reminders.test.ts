import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { emptyLibrary, dateMs } from '../shared/model.ts';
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
import type { Repository } from '../electron/services/storage/repository.ts';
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
test('runtime delivers each due notification once and cancels edited rules', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-runtime-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const state = emptyLibrary();
  let revision = 'first';
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(id), kind: 'date', fireAt: new Date(now + 5000).toISOString() },
    ],
  };
  const repo = {
    root: directory,
    state,
    snapshot: () => ({ state, revision }),
  } as unknown as Repository;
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
  revision = 'second';
  await runtime.tick(now + 10000);
  state.reminders = { enabled: false, rules: [] };
  revision = 'third';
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
  const repo = {
    root: directory,
    state,
    snapshot: () => ({ state, revision: 'same' }),
  } as unknown as Repository;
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
  let revision = 'before';
  state.reminders = {
    enabled: true,
    rules: [
      { ...defaultReminderRule(id), kind: 'date', fireAt: new Date(now + 5000).toISOString() },
    ],
  };
  const repo = {
    root: directory,
    state,
    snapshot: () => ({ state, revision }),
  } as unknown as Repository;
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
    revision = 'unrelated-appearance-edit';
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
  const repo = {
    root: directory,
    state,
    snapshot: () => ({ state, revision: 'same' }),
  } as unknown as Repository;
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
