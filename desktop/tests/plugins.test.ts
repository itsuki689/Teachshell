import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PluginHost } from '../electron/services/plugins/host.ts';
import type { PluginLease, PluginHostOptions } from '../electron/services/plugins/host.ts';
import { definePlugin, validatePluginManifest, validatePluginPolicy } from '../plugin-sdk/index.ts';
import type {
  PluginContext,
  PluginDefinition,
  PluginManifest,
  PluginPolicy,
} from '../plugin-sdk/index.ts';

const manifest: PluginManifest = {
  id: 'sample-school',
  name: '示例学校',
  description: '测试用学校插件',
  version: '1.0.0',
  apiVersion: 1,
  permissions: ['website.open', 'timetable.read', 'timetable.import', 'storage'],
  allowedHosts: ['school.example.edu', 'login.example.edu'],
};
const policy: PluginPolicy = {
  enabled: true,
  permissions: [...manifest.permissions],
  hosts: [...manifest.allowedHosts],
};
const definition = (patch: Partial<PluginDefinition> = {}): PluginDefinition => ({
  manifest,
  defaultPolicy: policy,
  ...patch,
});
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function fixture(
  t: TestContext,
  definitions = [definition()],
  extra: Partial<PluginHostOptions> = {},
) {
  const directory = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-plugin-')),
  );
  const options = { directory, workspaceID: 'workspace-a', definitions, ...extra };
  const host = await PluginHost.open(options);
  t.after(async () => {
    await host.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  });
  return { host, directory, options };
}

test('SDK validates versioned declarations and only grants declared permissions and exact hosts', () => {
  for (const patch of [
    { apiVersion: 2 },
    { id: '../other' },
    { version: 'latest' },
    { permissions: ['filesystem'] },
    { permissions: ['storage', 'storage'] },
    { allowedHosts: ['*.example.edu'] },
    { allowedHosts: ['school.example.edu:443'] },
    { allowedHosts: ['https://school.example.edu'] },
    { extra: true },
  ])
    assert.throws(() => validatePluginManifest({ ...manifest, ...patch }));
  assert.throws(
    () => validatePluginPolicy({ ...policy, permissions: ['shell'] }, manifest),
    /未声明/,
  );
  assert.throws(
    () => validatePluginPolicy({ ...policy, hosts: ['other.example.edu'] }, manifest),
    /未声明/,
  );
  assert.throws(() => validatePluginPolicy({ ...policy, enabled: 'true' }, manifest));
  const plugin = definePlugin(definition());
  assert.throws(() => (plugin.manifest.permissions as string[]).push('shell'));
  assert.throws(() => (plugin.manifest.allowedHosts as string[]).push('other.example.edu'));
});

test('valid IDs matching object properties initialize and persist their own policy records', async (t) => {
  const { host, options } = await fixture(
    t,
    ['constructor', 'prototype'].map((id) => definition({ manifest: { ...manifest, id } })),
  );
  for (const id of ['constructor', 'prototype']) {
    assert.equal(await host.run(id, 'timetable.read', async () => id), id);
    await host.setPolicy(id, { ...policy, enabled: false });
  }
  await host.close();
  const reopened = await PluginHost.open(options);
  t.after(() => reopened.close());
  for (const view of reopened.list()) {
    assert.equal(view.enabled, false);
    assert.equal(view.status, 'disabled');
  }
});

test('activation is shared, operations are brokered and views cannot mutate host grants', async (t) => {
  const gate = deferred(),
    started = deferred();
  let activations = 0;
  const { host } = await fixture(t, [
    definition({
      async activate() {
        activations++;
        started.resolve();
        await gate.promise;
      },
    }),
  ]);
  const first = host.run(
    manifest.id,
    'website.open',
    async () => 'first',
    'https://school.example.edu/',
  );
  await started.promise;
  const second = host.run(manifest.id, 'timetable.read', async () => 'second');
  gate.resolve();
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second']);
  assert.equal(activations, 1);
  const view = host.list()[0];
  view.permissions.length = 0;
  (view.manifest.allowedHosts as string[]).push('evil.example');
  host.check(manifest.id, 'website.open', 'https://login.example.edu:443/');
  for (const url of [
    'http://school.example.edu',
    'https://school.example.edu.evil.example',
    'https://user@school.example.edu',
    'https://school.example.edu:8443',
  ])
    assert.throws(() => host.check(manifest.id, 'website.open', url), /域名/);
  assert.throws(() => host.check('unknown-plugin', 'storage'), /未注册/);
});

test('new plugins default to disabled while compatibility defaults persist once without granting upgrades', async (t) => {
  const original = definition({
    manifest: { ...manifest, permissions: ['website.open'], allowedHosts: ['school.example.edu'] },
    defaultPolicy: { enabled: true, permissions: ['website.open'], hosts: ['school.example.edu'] },
  });
  const { host, options } = await fixture(t, [
    original,
    { manifest: { ...manifest, id: 'new-plugin' } },
  ]);
  assert.equal(host.list()[1].enabled, false);
  await assert.rejects(
    host.run('new-plugin', 'storage', async () => {}),
    /停用/,
  );
  await host.close();
  const upgraded = await PluginHost.open({
    ...options,
    definitions: [
      definition({ manifest: { ...manifest, version: '2.0.0' } }),
      { manifest: { ...manifest, id: 'new-plugin' } },
    ],
  });
  t.after(() => upgraded.close());
  upgraded.check(manifest.id, 'website.open', 'https://school.example.edu');
  assert.throws(() => upgraded.check(manifest.id, 'storage'), /未授权/);
  assert.throws(
    () => upgraded.check(manifest.id, 'website.open', 'https://login.example.edu'),
    /域名/,
  );
  assert.deepEqual(upgraded.list()[0].permissions, ['website.open']);
});

test('disable invalidates synchronously and drains a write that already entered its commit boundary', async (t) => {
  const gate = deferred(),
    entered = deferred();
  let lease!: PluginLease,
    completed = false,
    stopped = false;
  const { host } = await fixture(t);
  const run = host.run(manifest.id, 'timetable.import', async (value) => {
    lease = value;
    host.assertLease(value, 'timetable.import');
    entered.resolve();
    await gate.promise;
    completed = true;
  });
  const rejected = assert.rejects(run, /失效|停用/);
  await entered.promise;
  const stop = host.setPolicy(manifest.id, { ...policy, enabled: false }).then(() => {
    stopped = true;
  });
  assert.throws(() => host.assertLease(lease), /失效/);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(stopped, false);
  gate.resolve();
  await Promise.all([rejected, stop]);
  assert.equal(completed, true);
  assert.equal(host.list()[0].status, 'disabled');
  await host.setPolicy(manifest.id, policy);
  await host.run(manifest.id, 'timetable.read', async () => {});
  assert.throws(() => host.assertLease(lease), /失效/);
});

test('revocation cancels a queued precommit operation and old hosts cannot reuse leases', async (t) => {
  const gate = deferred(),
    started = deferred();
  let wrote = false,
    lease!: PluginLease;
  const { host, options } = await fixture(t);
  const action = host.run(manifest.id, 'timetable.import', async (value) => {
    lease = value;
    started.resolve();
    await gate.promise;
    host.assertLease(value, 'timetable.import');
    wrote = true;
  });
  const rejected = assert.rejects(action, /失效/);
  await started.promise;
  const stopped = host.setPolicy(manifest.id, { ...policy, permissions: ['website.open'] });
  gate.resolve();
  await Promise.all([stopped, rejected]);
  assert.equal(wrote, false);
  await host.close();
  const reopened = await PluginHost.open({ ...options, workspaceID: 'workspace-b' });
  t.after(() => reopened.close());
  await reopened.run(manifest.id, 'website.open', async () => {});
  assert.throws(() => reopened.assertLease(lease), /失效/);
});

test('activation failure releases resources once in reverse completion order and can retry', async (t) => {
  const events: string[] = [];
  let fail = true;
  const { host } = await fixture(t, [
    definition({
      activate(context) {
        context.onDispose(async () => {
          events.push('first-start');
          await Promise.resolve();
          events.push('first-end');
        });
        context.onDispose(async () => {
          events.push('second-start');
          await Promise.resolve();
          events.push('second-end');
        });
        if (fail) throw new Error('activation fixture failure');
      },
      deactivate() {
        events.push('deactivate');
      },
    }),
  ]);
  await assert.rejects(
    host.run(manifest.id, 'storage', async () => {}),
    /fixture/,
  );
  assert.equal(host.list()[0].status, 'error');
  assert.deepEqual(events, [
    'deactivate',
    'second-start',
    'second-end',
    'first-start',
    'first-end',
  ]);
  fail = false;
  await host.retry(manifest.id);
  assert.equal(host.list()[0].status, 'active');
});

test('disposers registered after abort execute exactly once and stop waits for them', async (t) => {
  const entered = deferred(),
    release = deferred(),
    disposed = deferred();
  let context!: PluginContext,
    calls = 0;
  const { host } = await fixture(t, [
    definition({
      async activate(value) {
        context = value;
        entered.resolve();
        await release.promise;
        context.onDispose(async () => {
          calls++;
          await disposed.promise;
        });
      },
    }),
  ]);
  const run = host.run(manifest.id, 'storage', async () => {});
  const rejected = assert.rejects(run, /失效/);
  await entered.promise;
  const stop = host.setPolicy(manifest.id, { ...policy, enabled: false });
  release.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1);
  disposed.resolve();
  await Promise.all([stop, rejected]);
  assert.equal(calls, 1);
});

test('a failing disposer does not skip later cleanup and explicit retry retries only unfinished resources', async (t) => {
  let fail = true;
  const calls: string[] = [];
  const { host } = await fixture(t, [
    definition({
      activate(context) {
        context.onDispose(() => {
          calls.push('first');
        });
        context.onDispose(() => {
          calls.push('second');
          if (fail) throw new Error('cleanup fixture failure');
        });
      },
    }),
  ]);
  await host.run(manifest.id, 'storage', async () => {});
  await assert.rejects(
    host.setPolicy(manifest.id, { ...policy, enabled: false }),
    /cleanup fixture/,
  );
  assert.deepEqual(calls, ['second', 'first']);
  assert.equal(host.list()[0].status, 'error');
  fail = false;
  await host.retry(manifest.id);
  assert.deepEqual(calls, ['second', 'first', 'second']);
  assert.equal(host.list()[0].status, 'disabled');
});

test('host shutdown rejects new and old capabilities immediately and waits for actual in-flight work', async (t) => {
  const gate = deferred(),
    started = deferred();
  const { host } = await fixture(t);
  let lease!: PluginLease,
    finished = false;
  const action = host.run(manifest.id, 'timetable.import', async (value) => {
    lease = value;
    started.resolve();
    await gate.promise;
  });
  const rejected = assert.rejects(action, /关闭/);
  await started.promise;
  const closing = host.close();
  assert.equal(host.close(), closing);
  void closing.then(() => {
    finished = true;
  });
  assert.throws(() => host.assertLease(lease), /关闭/);
  await assert.rejects(
    host.run(manifest.id, 'storage', async () => {}),
    /关闭/,
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(finished, false);
  gate.resolve();
  await Promise.all([closing, rejected]);
  assert.equal(finished, true);
});

test('hung operations report failed cleanup rather than a successful stop and other plugins still work', async (t) => {
  const gate = deferred(),
    started = deferred();
  const other = definition({ manifest: { ...manifest, id: 'other-plugin' } });
  const { host } = await fixture(t, [definition(), other], { lifecycleTimeoutMs: 30 });
  const action = host.run(manifest.id, 'storage', async () => {
    started.resolve();
    await gate.promise;
  });
  const rejected = assert.rejects(action, /失效/);
  await started.promise;
  await assert.rejects(host.setPolicy(manifest.id, { ...policy, enabled: false }), /超时/);
  assert.equal(host.list()[0].status, 'error');
  assert.equal(await host.run('other-plugin', 'storage', async () => 'usable'), 'usable');
  gate.resolve();
  await rejected;
  await host.retry(manifest.id);
  assert.equal(host.list()[0].status, 'disabled');
});

test('plugin storage is namespaced JSON with key/value quotas and survives host recreation', async (t) => {
  const contexts = new Map<string, PluginContext>();
  const plugins = ['sample-school', 'other-plugin'].map((id) =>
    definition({
      manifest: { ...manifest, id },
      activate(context) {
        contexts.set(id, context);
      },
    }),
  );
  const { host, options } = await fixture(t, plugins);
  for (const id of contexts.keys()) assert.fail('Activation must be lazy: ' + id);
  await Promise.all(plugins.map((p) => host.run(p.manifest.id, 'storage', async () => {})));
  const first = contexts.get('sample-school')!,
    second = contexts.get('other-plugin')!;
  await first.storage.set('choice', { nested: ['α', 3, true] });
  assert.equal(await second.storage.get('choice'), undefined);
  const data = (await first.storage.get('choice')) as any;
  data.nested.push('mutated');
  assert.deepEqual(await first.storage.get('choice'), { nested: ['α', 3, true] });
  for (const key of ['../outside', '/absolute', '__proto__', 'x/y'])
    assert.throws(() => first.storage.set(key, 'bad'), /键/);
  assert.throws(() => first.storage.set('large', 'x'.repeat(65536)), /配额/);
  assert.throws(() => first.storage.set('invalid', Number.NaN), /JSON/);
  await host.close();
  assert.throws(() => first.storage.get('choice'), /关闭/);
  const reopened = await PluginHost.open(options);
  t.after(() => reopened.close());
  await reopened.run(manifest.id, 'storage', async () => {});
  assert.deepEqual(await contexts.get(manifest.id)!.storage.get('choice'), {
    nested: ['α', 3, true],
  });
});

test('revoking storage before the atomic publish leaves previous JSON untouched', async (t) => {
  let context!: PluginContext;
  const { host, directory } = await fixture(t, [
    definition({
      activate(value) {
        context = value;
      },
    }),
  ]);
  await host.run(manifest.id, 'storage', async () => {});
  await context.storage.set('choice', 'before');
  const gate = deferred(),
    entered = deferred();
  const original = fs.open;
  fs.open = (async (...args: Parameters<typeof fs.open>) => {
    const handle = await original(...args);
    if (String(args[0]).startsWith(directory + path.sep + '.plugin-')) {
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        entered.resolve();
        await gate.promise;
        await sync();
      };
    }
    return handle;
  }) as typeof fs.open;
  t.after(() => {
    fs.open = original;
  });
  const saving = context.storage.set('choice', 'after');
  const rejected = assert.rejects(saving, /失效/);
  await entered.promise;
  const stop = host.setPolicy(manifest.id, {
    ...policy,
    permissions: policy.permissions.filter((p) => p !== 'storage'),
  });
  fs.open = original;
  gate.resolve();
  await Promise.all([rejected, stop]);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(directory, 'storage-sample-school.json'), 'utf8'))
      .choice,
    'before',
  );
});

test('policy write failure fails closed and retry cannot claim unpersisted new grants', async (t) => {
  const { host, directory } = await fixture(t);
  await host.run(manifest.id, 'storage', async () => {});
  const original = fs.rename;
  fs.rename = (async (from, to) => {
    if (String(to) === path.join(directory, 'policies.json'))
      throw new Error('policy write fixture failure');
    return original(from, to);
  }) as typeof fs.rename;
  try {
    await assert.rejects(host.setPolicy(manifest.id, { ...policy, enabled: false }), /fixture/);
  } finally {
    fs.rename = original;
  }
  assert.equal(host.list()[0].status, 'error');
  assert.equal(host.list()[0].enabled, true);
  assert.equal(
    JSON.parse(await fs.readFile(path.join(directory, 'policies.json'), 'utf8')).plugins[
      manifest.id
    ].enabled,
    true,
  );
  await host.retry(manifest.id);
  assert.equal(host.list()[0].status, 'active');
});

test('concurrent failed policy changes roll back to verified disk grants, not another pending request', async (t) => {
  const { host, directory } = await fixture(t);
  const original = fs.rename;
  fs.rename = (async (from, to) => {
    if (String(to) === path.join(directory, 'policies.json'))
      throw new Error('queued persistence failure');
    return original(from, to);
  }) as typeof fs.rename;
  try {
    const first = host.setPolicy(manifest.id, { ...policy, enabled: false });
    const second = host.setPolicy(manifest.id, { enabled: false, permissions: [], hosts: [] });
    await Promise.all([
      assert.rejects(first, /persistence/),
      assert.rejects(second, /persistence/),
    ]);
  } finally {
    fs.rename = original;
  }
  assert.equal(host.list()[0].status, 'error');
  assert.equal(host.list()[0].enabled, true);
  assert.deepEqual(host.list()[0].permissions, policy.permissions);
  await host.retry(manifest.id);
  assert.equal(host.list()[0].status, 'active');
  assert.equal(
    JSON.parse(await fs.readFile(path.join(directory, 'policies.json'), 'utf8')).plugins[
      manifest.id
    ].enabled,
    true,
  );
});

test('post-rename directory sync failure reconciles published policy and explicit retry persists recovery', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows does not fsync directory handles');
  const { host, directory } = await fixture(t);
  const original = fs.open;
  fs.open = (async (...args: Parameters<typeof fs.open>) => {
    const handle = await original(...args);
    if (String(args[0]) === directory)
      handle.sync = async () => {
        throw new Error('directory sync fixture failure');
      };
    return handle;
  }) as typeof fs.open;
  try {
    await assert.rejects(
      host.setPolicy(manifest.id, { ...policy, enabled: false }),
      /sync fixture/,
    );
  } finally {
    fs.open = original;
  }
  assert.equal(host.list()[0].enabled, false);
  assert.equal(host.list()[0].status, 'error');
  assert.equal(
    JSON.parse(await fs.readFile(path.join(directory, 'policies.json'), 'utf8')).plugins[
      manifest.id
    ].enabled,
    false,
  );
  await host.retry(manifest.id);
  assert.equal(host.list()[0].status, 'disabled');
});

test('storage symlinks, corrupt preferences and unsupported config versions never overwrite files', async (t) => {
  let context!: PluginContext;
  const { host, directory, options } = await fixture(t, [
    definition({
      activate(value) {
        context = value;
      },
    }),
  ]);
  await host.run(manifest.id, 'storage', async () => {});
  const outside = path.join(directory, 'outside.json');
  await fs.writeFile(outside, '{"keep":true}');
  await fs.symlink(outside, path.join(directory, 'storage-sample-school.json'));
  await assert.rejects(context.storage.set('choice', 'bad'), /符号链接/);
  assert.equal(await fs.readFile(outside, 'utf8'), '{"keep":true}');
  await host.close();
  for (const invalid of ['{broken', '{"version":2,"plugins":{}}']) {
    await fs.writeFile(path.join(directory, 'policies.json'), invalid);
    await assert.rejects(PluginHost.open(options));
    assert.equal(await fs.readFile(path.join(directory, 'policies.json'), 'utf8'), invalid);
  }
});

test('unknown plugin preferences survive updates while removed grants are not restored on upgrade', async (t) => {
  const { host, directory, options } = await fixture(t);
  await host.close();
  const file = path.join(directory, 'policies.json');
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  saved.futureMetadata = { keep: 'top-level' };
  saved.plugins.absent = { arbitrary: { keep: true } };
  saved.plugins[manifest.id].futureMetadata = 'record';
  await fs.writeFile(file, JSON.stringify(saved));
  const reduced = await PluginHost.open({
    ...options,
    definitions: [
      definition({
        manifest: {
          ...manifest,
          permissions: ['website.open'],
          allowedHosts: ['school.example.edu'],
        },
        defaultPolicy: {
          enabled: true,
          permissions: ['website.open'],
          hosts: ['school.example.edu'],
        },
      }),
    ],
  });
  await reduced.close();
  const updated = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(updated.plugins.absent, saved.plugins.absent);
  assert.deepEqual(updated.futureMetadata, saved.futureMetadata);
  assert.equal(updated.plugins[manifest.id].futureMetadata, 'record');
  const restored = await PluginHost.open(options);
  t.after(() => restored.close());
  assert.throws(() => restored.check(manifest.id, 'storage'), /未授权/);
});

test('external runtime failure revokes old leases, exposes error and allows explicit recovery', async (t) => {
  let context!: PluginContext,
    released = 0;
  const { host } = await fixture(t, [
    definition({
      activate(value) {
        context = value;
        value.onDispose(() => {
          released++;
        });
      },
    }),
  ]);
  const lease = await host.run(manifest.id, 'storage', async (lease) => lease);
  const failed = host.reportFailure(manifest.id, new Error('Sandbox process exited'));
  assert.equal(context.signal.aborted, true);
  assert.throws(() => host.assertLease(lease), /失效/);
  await failed;
  assert.equal(released, 1);
  assert.equal(host.list()[0].status, 'error');
  await assert.rejects(
    host.run(manifest.id, 'storage', async () => {}),
    /失败/,
  );
  await host.retry(manifest.id);
  await host.run(manifest.id, 'storage', async () => context.storage.set('recovered', true));
  assert.equal(await context.storage.get('recovered'), true);
  assert.throws(() => host.assertLease(lease), /失效/);
});

test('uninstall revokes quarantined policy without deleting private data', async (t) => {
  let context!: PluginContext;
  const { host, options } = await fixture(t, [
    definition({
      activate(value) {
        context = value;
      },
    }),
  ]);
  await host.run(manifest.id, 'storage', async () =>
    context.storage.set('keep', 'private setting'),
  );
  await host.close();
  const quarantined = await PluginHost.open({ ...options, definitions: [] });
  await quarantined.revokeRetainedPolicy(manifest.id);
  await quarantined.close();
  const restored = await PluginHost.open(options);
  assert.equal(restored.list()[0].enabled, false);
  assert.deepEqual(restored.list()[0].permissions, []);
  await restored.setPolicy(manifest.id, policy);
  await restored.run(manifest.id, 'storage', async () => {});
  assert.equal(await context.storage.get('keep'), 'private setting');
  await restored.close();
});
