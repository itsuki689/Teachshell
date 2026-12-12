import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { seed, sizes, warmups, saveSamples, summarize } from './library-benchmark-fixture.mjs';
import { ReminderRuntime } from '../electron/services/reminders.ts';
import { Repository } from '../electron/services/storage/repository.ts';

const tickSamples = 60;
const now = Date.parse('2026-09-01T09:00:00+08:00');

async function measure(count, operation) {
  const durations = [];
  for (let i = 0; i < warmups + count; i++) {
    const start = performance.now();
    await operation(i);
    if (i >= warmups) durations.push(performance.now() - start);
  }
  return summarize(durations);
}

// Keep timing hooks out of production and idle-tick samples. The queue includes
// the writer/restore preflight; write includes validation, the journal and reply.
async function profileSaves(repo, id) {
  const rows = [];
  const serial = repo.serial.bind(repo);
  let row;
  const hooks = [];
  try {
    hooks.push(
      mock.method(repo, 'serial', (action) => {
        const queued = performance.now();
        return serial(() => {
          row.queue = performance.now() - queued;
          return action();
        });
      }),
    );
    for (const method of ['scan', 'write']) {
      const original = repo[method].bind(repo);
      hooks.push(
        mock.method(repo, method, async (...args) => {
          const start = performance.now();
          const value = await original(...args);
          row[method] += performance.now() - start;
          return value;
        }),
      );
    }
    const files = path.join(repo.root, 'files');
    for (const method of ['lstat', 'readdir']) {
      const original = fs[method];
      hooks.push(
        mock.method(fs, method, (file, ...args) => {
          if (file === files || String(file).startsWith(files + path.sep)) row[method]++;
          return original(file, ...args);
        }),
      );
    }
    const savePlan = await measure(saveSamples, async (i) => {
      row = { queue: 0, scan: 0, write: 0, readdir: 0, lstat: 0 };
      await repo.savePlan({ id, title: '学习计划 ' + (i % 2) });
      // A mock otherwise retains every input and every returned library snapshot.
      for (const hook of hooks) hook.mock.resetCalls();
      if (i >= warmups) rows.push(row);
    });
    const phase = (key) => summarize(rows.map((row) => row[key]));
    const accesses = (key) => Math.max(...rows.map((row) => row[key]));
    const maxFileCallsPerSave = { readdir: accesses('readdir'), lstat: accesses('lstat') };
    assert.deepEqual(maxFileCallsPerSave, { readdir: 0, lstat: 0 });
    return {
      savePlan,
      queue: phase('queue'),
      scan: phase('scan'),
      write: phase('write'),
      maxFileCallsPerSave,
    };
  } finally {
    for (const hook of hooks) hook.mock.restore();
  }
}

async function benchmark(size) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-benchmark-'));
  const root = path.join(temp, 'library');
  let repo, reminders;
  try {
    const id = await seed(root, size);
    repo = await Repository.open(root);
    const { materials } = repo.state;
    assert.equal(materials.length, size);
    assert.ok(materials.every((m) => m.isManaged && !m.isMissing && m.size === 1));
    const timings = process.argv.includes('--profile')
      ? await profileSaves(repo, id)
      : {
          savePlan: await measure(saveSamples, (i) =>
            repo.savePlan({ id, title: '学习计划 ' + (i % 2) }),
          ),
        };
    const disk = JSON.parse(await fs.readFile(path.join(root, 'library.json'), 'utf8'));
    assert.equal(disk.tasks[0].title, '学习计划 ' + ((warmups + saveSamples - 1) % 2));
    assert.equal(disk.materials.length, size);
    let notifications = 0;
    reminders = new ReminderRuntime({
      directory: path.join(temp, 'reminders'),
      repository: () => repo,
      supported: () => true,
      deliver: async () => {
        notifications++;
      },
    });
    // tick() reports failures through status() instead of rejecting the promise.
    const initialStatus = reminders.status().status;
    const idleTick = await measure(tickSamples, () => reminders.tick(now));
    assert.equal(reminders.status().status, initialStatus);
    assert.equal(notifications, 0);
    console.log(JSON.stringify({ files: size, ...timings, idleTick }));
  } finally {
    try {
      await reminders?.stop();
      await repo?.close();
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
}

console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    warmups,
    saveSamples,
    tickSamples,
  }),
);
for (const size of sizes) await benchmark(size);
