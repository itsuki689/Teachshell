import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { swiftNow } from '../shared/model.ts';
import {
  NotificationRejected,
  ReminderLog,
  submitNotification,
} from '../electron/services/reminder-delivery.ts';

async function setup(t: TestContext) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'reminder-log-'));
  const log = new ReminderLog(directory);
  t.after(async () => {
    await log.flush();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const id = randomUUID();
  const item = {
    id: randomUUID(),
    ruleID: randomUUID(),
    title: '提交实验报告',
    sound: true,
    fireAt: swiftNow() - 600,
    deadlineAt: Date.now() + 600000,
    body: '不应保存的通知正文',
  };
  return { log, directory, id, item };
}

test('request, native acceptance and user click are distinct; late feedback updates only the source library', async (t) => {
  const { log, id, item, directory } = await setup(t);
  const other = randomUUID();
  let signal!: ReturnType<typeof log.begin>;
  await submitNotification(
    log.begin(id, item),
    (feedback) => {
      signal = feedback;
    },
    5,
  );
  const requested = (await log.list(id)).history;
  assert.equal(requested[0].state, 'requested');
  assert.equal(requested[0].catchUp, true);
  signal('accepted');
  assert.equal((await log.list(id)).history[0].state, 'accepted');
  const another = log.begin(other, item);
  another('failed', '权限未开启');
  signal('clicked');
  signal('accepted');
  await log.flush();
  const restarted = new ReminderLog(directory);
  assert.equal((await restarted.list(id)).history.length, 1);
  assert.equal((await restarted.list(id)).history[0].state, 'clicked');
  assert.equal((await restarted.list(other)).history[0].reason, '权限未开启');
  assert.ok(!(await fs.readFile(path.join(directory, id + '.json'), 'utf8')).includes(item.body));
});

test('thrown, asynchronous and late platform errors have a bounded, visible explanation', async (t) => {
  const { log, id, item } = await setup(t);
  await assert.rejects(
    submitNotification(log.begin(id, item), () => {
      throw new Error('系统设置禁止通知');
    }),
    NotificationRejected,
  );
  await assert.rejects(
    submitNotification(log.begin(id, item), (report) => {
      setTimeout(() => report('failed', '不可用\n' + 'x'.repeat(500)), 5);
    }),
    NotificationRejected,
  );
  let signal!: ReturnType<typeof log.begin>;
  await submitNotification(
    log.begin(id, item),
    (feedback) => {
      signal = feedback;
    },
    5,
  );
  signal('failed');
  const { history } = await log.list(id);
  assert.deepEqual(
    history.map((h) => h.state),
    ['failed', 'failed', 'failed'],
  );
  assert.equal(history[2].reason, '系统设置禁止通知');
  assert.equal(history[1].reason?.length, 300);
  assert.ok(!history[1].reason?.includes('\n'));
  assert.equal(history[0].reason, '系统未提供失败原因');
});

test('local history is bounded and a delayed click never resurrects an evicted entry', async (t) => {
  const { log, id, item } = await setup(t);
  const initial = log.begin(id, item);
  for (let n = 1; n <= 31; n++) log.begin(id, { ...item, title: '测试 ' + n });
  initial('clicked');
  const { history } = await log.list(id);
  assert.equal(history.length, 30);
  assert.equal(history[0].title, '测试 31');
  assert.equal(history.at(-1)?.title, '测试 2');
});

test('a corrupt log cannot suppress a notification or be overwritten', async (t) => {
  const { log, id, item, directory } = await setup(t);
  const file = path.join(directory, id + '.json');
  await fs.writeFile(file, 'bad');
  let submitted = false;
  await submitNotification(log.begin(id, item), (report) => {
    submitted = true;
    report('accepted');
  });
  assert.ok(submitted);
  const view = await log.list(id);
  assert.deepEqual(view.history, []);
  assert.match(view.historyError!, /无法读取/);
  assert.equal(await fs.readFile(file, 'utf8'), 'bad');
});
