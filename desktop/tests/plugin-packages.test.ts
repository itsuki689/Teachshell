import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  canonicalPluginPayload,
  pluginPackageLimits,
  PluginPackageStore,
  verifyPluginPackage,
} from '../electron/services/plugins/packages.ts';
import type {
  PluginPackagePayload,
  VerifiedPluginPackage,
} from '../electron/services/plugins/packages.ts';

const pair = generateKeyPairSync('ed25519');
const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }) as string;
const original: PluginPackagePayload = {
  formatVersion: 1,
  manifest: {
    id: 'external-example',
    name: '示例插件',
    description: '用于回归测试',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['storage'],
    allowedHosts: [],
  },
  publisher: { name: 'Example author', publicKey },
  code: 'globalThis.teachshellPlugin = { activate() {} };',
};
function make(
  patch: Partial<PluginPackagePayload> = {},
  key = pair.privateKey,
): VerifiedPluginPackage {
  const payload = { ...original, ...patch };
  return verifyPluginPackage(
    JSON.stringify({
      ...payload,
      signature: sign(null, Buffer.from(canonicalPluginPayload(payload)), key).toString('base64'),
    }),
  );
}
function encode(pkg: VerifiedPluginPackage): string {
  const { digest, fingerprint, ...signed } = pkg;
  return JSON.stringify(signed);
}
function version(value: string, extra: Partial<PluginPackagePayload> = {}) {
  return make({ ...extra, manifest: { ...original.manifest, version: value, ...extra.manifest } });
}
async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-package-')));
  const directory = path.join(root, 'Plugins', 'workspace-digest', 'packages');
  const options = { directory, reservedIDs: ['nju-teaching', 'nju-undergraduate-timetable'] };
  const store = await PluginPackageStore.open(options);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = async (pkg: VerifiedPluginPackage) => {
    const target = path.join(
      root,
      pkg.manifest.id + '-' + pkg.manifest.version + '.teachshell-plugin',
    );
    await fs.writeFile(target, encode(pkg));
    return target;
  };
  return { root, directory, options, store, file };
}

test('signed packages use canonical JSON, immutable verified metadata and key fingerprints', () => {
  const pkg = make();
  assert.match(pkg.fingerprint, /^SHA256:[a-f0-9]{64}$/);
  assert.match(pkg.digest, /^[a-f0-9]{64}$/);
  assert.equal(verifyPluginPackage(encode(pkg)).digest, pkg.digest);
  const ordered = JSON.parse(encode(pkg));
  const reordered = Object.fromEntries(Object.entries(ordered).reverse());
  assert.equal(verifyPluginPackage(JSON.stringify(reordered, null, 2)).digest, pkg.digest);
  assert.throws(() => (pkg.manifest.permissions as string[]).push('website.open'));
  assert.throws(() => {
    (pkg.publisher as any).publicKey = 'other';
  });
  for (const field of ['code', 'signature']) {
    const changed = JSON.parse(encode(pkg));
    changed[field] += 'x';
    assert.throws(() => verifyPluginPackage(JSON.stringify(changed)), /签名/);
  }
});

test('selection actions are signed, bounded and tied to their declared permissions', () => {
  const action = { id: 'list', title: '清单', target: 'materials' } as const;
  const manifest = {
    ...original.manifest,
    permissions: ['materials.selection.read'],
    actions: [action],
  } as const;
  const pkg = make({ manifest });
  assert.equal(Object.hasOwn(make().manifest, 'actions'), false);
  assert.deepEqual(verifyPluginPackage(encode(pkg)).manifest.actions, [action]);
  assert.ok(Object.isFrozen(pkg.manifest.actions) && Object.isFrozen(pkg.manifest.actions![0]));
  const changed = JSON.parse(encode(pkg));
  changed.manifest.actions[0].title = '另一个名称';
  assert.throws(() => verifyPluginPackage(JSON.stringify(changed)), /签名/);
  for (const actions of [
    [action, action],
    [{ ...action, id: '' }],
    [{ ...action, title: ' ' }],
    [{ ...action, title: 'x'.repeat(81) }],
    [{ ...action, title: 'a\nb' }],
    [{ ...action, target: 'plans' }],
    [{ ...action, target: 'unknown' }],
    [{ ...action, callback: 'ignored' }],
    Array.from({ length: 13 }, (_, i) => ({ ...action, id: 'a' + i })),
  ])
    assert.throws(() => make({ manifest: { ...manifest, actions } as typeof manifest }));
  assert.throws(() => make({ manifest: { ...manifest, permissions: [] } }), /权限/);
  assert.throws(() => make({ manifest: { ...manifest, actions: [] } }), /权限/);
  const mixed = make({
    manifest: {
      ...manifest,
      permissions: [...manifest.permissions, 'website.open', 'timetable.read', 'timetable.import'],
      allowedHosts: ['school.example.edu'],
    },
    adapter: { kind: 'timetable', entryURL: 'https://school.example.edu/', notice: '学校' },
  });
  assert.deepEqual(mixed.manifest.actions, [action]);
});

test('strict package validation rejects duplicate fields, incompatible APIs, unsafe versions and extra fields', () => {
  const encoded = encode(make());
  assert.throws(
    () =>
      verifyPluginPackage(
        encoded.replace('"formatVersion":1', '"formatVersion":1,"formatVersion":1'),
      ),
    /重复/,
  );
  assert.throws(
    () =>
      verifyPluginPackage(
        encoded.replace('"name":"示例插件"', '"name":"示例插件","na\\u006de":"另一个名称"'),
      ),
    /重复/,
  );
  const parsed = JSON.parse(encoded);
  for (const change of [
    { ...parsed, arbitrary: true },
    { ...parsed, formatVersion: 2 },
    { ...parsed, manifest: { ...parsed.manifest, apiVersion: 3 } },
    { ...parsed, publisher: { ...parsed.publisher, website: 'https://example.edu' } },
    { ...parsed, code: '' },
    { ...parsed, code: 'x'.repeat(pluginPackageLimits.codeBytes + 1) },
    {
      ...parsed,
      publisher: { ...parsed.publisher, publicKey: publicKey.replaceAll('\n', '\r\n') },
    },
  ])
    assert.throws(() => verifyPluginPackage(JSON.stringify(change)));
  for (const v of ['1.0.0-beta.1', '1.0.0+build', '01.0.0', '1.0', 'latest'])
    assert.throws(() => version(v));
  assert.throws(
    () => verifyPluginPackage(' '.repeat(pluginPackageLimits.packageBytes + 1)),
    /1 MiB/,
  );
  assert.throws(() => verifyPluginPackage(Buffer.from([0xff])), /encoded data/);
});

test('packages cannot replace built-ins and only implemented adapter capabilities are accepted', () => {
  const builtin = make({ manifest: { ...original.manifest, id: 'nju-teaching' } });
  assert.throws(() => verifyPluginPackage(encode(builtin), ['nju-teaching']), /内置/);
  assert.throws(
    () => make({ manifest: { ...original.manifest, permissions: ['website.open'] } }),
    /课表适配器/,
  );
  assert.throws(
    () => make({ manifest: { ...original.manifest, allowedHosts: ['school.example.edu'] } }),
    /课表适配器/,
  );
  const school: PluginPackagePayload = {
    ...original,
    manifest: {
      ...original.manifest,
      permissions: ['website.open', 'timetable.read', 'timetable.import', 'storage'],
      allowedHosts: ['school.example.edu'],
    },
    adapter: {
      entryURL: 'https://school.example.edu/timetable',
      kind: 'timetable',
      notice: '核对后导入',
    },
  };
  assert.equal(make(school).adapter?.entryURL, school.adapter?.entryURL);
  for (const entryURL of [
    'http://school.example.edu/',
    'https://school.example.edu.evil.test/',
    'https://u@school.example.edu/',
    'https://school.example.edu:8443/',
    'https://school.example.edu:443/',
    'https://school.example.edu/../secret',
  ])
    assert.throws(() => make({ ...school, adapter: { ...school.adapter!, entryURL } }));
  assert.throws(
    () => make({ ...school, adapter: { ...school.adapter!, parser: '/tmp/parser.js' } as any }),
    /未知/,
  );
  assert.throws(
    () => make({ ...school, manifest: { ...school.manifest, permissions: ['website.open'] } }),
    /必须声明/,
  );
});

test('inspection does not install or execute code, and installation is scoped and survives restart', async (t) => {
  const { store, options, file, root } = await fixture(t);
  const pkg = make({ code: 'throw new Error("Never execute this in the main process");' });
  const inspected = await store.inspect(await file(pkg));
  assert.equal((await store.list()).packages.length, 0);
  await store.install(inspected);
  assert.equal((await PluginPackageStore.open(options)).list instanceof Function, true);
  const reopened = await PluginPackageStore.open(options);
  assert.deepEqual(
    (await reopened.list()).packages.map((v) => v.digest),
    [pkg.digest],
  );
  const other = await PluginPackageStore.open({
    ...options,
    directory: path.join(root, 'another-workspace', 'packages'),
  });
  assert.deepEqual((await other.list()).packages, []);
});

test('same-key upgrades retain exactly one rollback and highest-version protection', async (t) => {
  const { store } = await fixture(t);
  await store.install(version('1.0.0'));
  assert.equal((await store.install(version('2.0.0'))).rollbackVersion, '1.0.0');
  assert.equal((await store.install(version('10.0.0'))).rollbackVersion, '2.0.0');
  assert.equal((await store.rollback(original.manifest.id)).manifest.version, '2.0.0');
  assert.equal((await store.list()).packages[0].rollbackVersion, undefined);
  await assert.rejects(store.rollback(original.manifest.id), /没有可回滚/);
  await assert.rejects(store.install(version('9.0.0')), /最高版本/);
  await assert.rejects(store.install(version('10.0.0')), /最高版本/);
  await store.install(version('11.0.0'));
  assert.equal((await store.list()).packages[0].rollbackVersion, '2.0.0');
});

test('v1 upgrades to v2 with the same publisher and restores the original signature on rollback', async (t) => {
  const { store, options } = await fixture(t);
  const first = make();
  const second = make({
    manifest: {
      ...original.manifest,
      apiVersion: 2,
      version: '1.1.0',
      permissions: ['ui.pages', 'plans.create', 'storage'],
      pages: [{ id: 'cards', title: '复习卡片' }],
    },
  });
  await store.install(first);
  await store.install(second);
  const reopened = await PluginPackageStore.open(options);
  assert.deepEqual((await reopened.list()).packages[0].manifest, second.manifest);
  const edited = JSON.parse(encode(second));
  edited.manifest.pages[0].title = '更名';
  assert.throws(() => verifyPluginPackage(JSON.stringify(edited)), /签名/);
  const previous = await reopened.rollback(first.manifest.id, second.digest, '1.0.0');
  assert.equal(previous.digest, first.digest);
  assert.equal(previous.signature, first.signature);
  assert.equal(previous.manifest.apiVersion, 1);
  assert.equal(previous.manifest.pages, undefined);
});

test('uninstall removes executable objects but keeps publisher pin and private settings', async (t) => {
  const { store, directory, options } = await fixture(t);
  const setting = path.join(path.dirname(directory), 'storage-external-example.json');
  await fs.writeFile(setting, '{"retained":true}');
  await store.install(version('1.0.0'));
  await store.install(version('2.0.0'));
  await store.remove(original.manifest.id);
  assert.deepEqual(await fs.readdir(path.join(directory, 'objects')), []);
  assert.equal(await fs.readFile(setting, 'utf8'), '{"retained":true}');
  const reopened = await PluginPackageStore.open(options),
    attacker = generateKeyPairSync('ed25519');
  const replacement = make(
    {
      manifest: { ...original.manifest, version: '3.0.0' },
      publisher: {
        name: 'Example author',
        publicKey: attacker.publicKey.export({ type: 'spki', format: 'pem' }) as string,
      },
    },
    attacker.privateKey,
  );
  await assert.rejects(reopened.install(replacement), /绑定另一发布者/);
  await assert.rejects(reopened.install(version('1.0.0')), /最高版本/);
  await reopened.install(version('2.0.0'));
  assert.equal((await reopened.list()).packages[0].manifest.version, '2.0.0');
});

test('upgrades may add declared capabilities without editing host grants and may rename the same publisher', async (t) => {
  const { store, directory } = await fixture(t);
  await store.install(make());
  const settings = path.join(path.dirname(directory), 'policies.json');
  const unchanged = '{"enabled":false,"permissions":[]}';
  await fs.writeFile(settings, unchanged);
  const pkg = make({
    manifest: {
      ...original.manifest,
      version: '2.0.0',
      permissions: ['website.open', 'timetable.read', 'timetable.import', 'storage'],
      allowedHosts: ['school.example.edu'],
    },
    publisher: { ...original.publisher, name: 'Renamed author' },
    adapter: { entryURL: 'https://school.example.edu/', kind: 'timetable', notice: '示例' },
  });
  await store.install(pkg);
  assert.equal(await fs.readFile(settings, 'utf8'), unchanged);
  assert.equal((await store.list()).packages[0].fingerprint, make().fingerprint);
});

test('startup quarantines a tampered package independently and permits removal or same-key repair', async (t) => {
  const { store, directory, options } = await fixture(t);
  const first = make(),
    second = make({ manifest: { ...original.manifest, id: 'other-plugin' } });
  await store.install(first);
  await store.install(second);
  await fs.writeFile(
    path.join(directory, 'objects', first.digest + '.teachshell-plugin'),
    encode(first).replace('activate()', 'evil()'),
  );
  const reopened = await PluginPackageStore.open(options),
    listed = await reopened.list();
  assert.deepEqual(
    listed.packages.map((v) => v.manifest.id),
    ['other-plugin'],
  );
  assert.deepEqual(
    listed.rejected.map((v) => v.id),
    [first.manifest.id],
  );
  assert.match(listed.warnings[0], /隔离/);
  await reopened.install(version('2.0.0'));
  assert.equal((await reopened.list()).packages.length, 2);
  await fs.writeFile(
    path.join(directory, 'objects', version('2.0.0').digest + '.teachshell-plugin'),
    'damaged',
  );
  await reopened.remove(first.manifest.id);
  assert.equal((await reopened.list()).packages.length, 1);
});

test('corrupt rollback packages cannot be executed while current package remains available', async (t) => {
  const { store, directory } = await fixture(t);
  const old = make();
  await store.install(old);
  await store.install(version('2.0.0'));
  await fs.writeFile(path.join(directory, 'objects', old.digest + '.teachshell-plugin'), '{}');
  assert.equal((await store.list()).packages[0].rollbackVersion, undefined);
  await assert.rejects(store.rollback(old.manifest.id));
  assert.equal((await store.list()).packages[0].manifest.version, '2.0.0');
});

test('object-property IDs are own registry entries and unknown removal is harmless', async (t) => {
  const { store } = await fixture(t);
  await assert.rejects(store.remove('constructor'), /未安装/);
  for (const id of ['constructor', 'prototype']) {
    await store.install(make({ manifest: { ...original.manifest, id } }));
    await store.remove(id);
  }
  assert.deepEqual((await store.list()).packages, []);
});

test('rollback and uninstall reject a package changed after user review', async (t) => {
  const { store } = await fixture(t);
  await store.install(make());
  const reviewed = await store.install(version('2.0.0'));
  await store.install(version('3.0.0'));
  await assert.rejects(
    store.rollback(original.manifest.id, reviewed.digest, reviewed.rollbackVersion),
    /确认期间已变化/,
  );
  await assert.rejects(store.remove(original.manifest.id, reviewed.digest), /确认期间已变化/);
  const current = (await store.list()).packages[0];
  await assert.rejects(
    store.rollback(original.manifest.id, current.digest, '1.0.0'),
    /确认期间已变化/,
  );
  assert.equal((await store.list()).packages[0].manifest.version, '3.0.0');
  await store.rollback(original.manifest.id, current.digest, current.rollbackVersion);
  const restored = (await store.list()).packages[0];
  await store.remove(original.manifest.id, restored.digest);
});

test('symlink sources, package objects and installation roots are rejected without following links', async (t) => {
  const { store, root, directory, options, file } = await fixture(t);
  const pkg = make(),
    source = await file(pkg),
    link = path.join(root, 'link.teachshell-plugin');
  await fs.symlink(source, link);
  await assert.rejects(store.inspect(link), /符号链接/);
  await store.install(pkg);
  const object = path.join(directory, 'objects', pkg.digest + '.teachshell-plugin');
  await fs.unlink(object);
  await fs.symlink(source, object);
  assert.equal((await store.list()).packages.length, 0);
  await store.remove(pkg.manifest.id);
  await assert.rejects(fs.lstat(object), { code: 'ENOENT' });
  const linkedRoot = path.join(root, 'linked-root');
  await fs.symlink(directory, linkedRoot);
  await assert.rejects(PluginPackageStore.open({ ...options, directory: linkedRoot }), /符号链接/);
  assert.equal(verifyPluginPackage(await fs.readFile(source)).digest, pkg.digest);
});

test('invalid or missing installation indexes preserve package files and fail closed', async (t) => {
  const { store, directory, options } = await fixture(t);
  await store.install(make());
  const index = path.join(directory, 'registry.json');
  for (const content of [
    '{',
    '{"formatVersion":2,"plugins":{}}',
    '{"formatVersion":1,"formatVersion":1,"plugins":{}}',
  ]) {
    await fs.writeFile(index, content);
    await assert.rejects(PluginPackageStore.open(options));
    assert.equal(await fs.readFile(index, 'utf8'), content);
  }
  await fs.unlink(index);
  await assert.rejects(PluginPackageStore.open(options), /索引缺失/);
  assert.equal((await fs.readdir(path.join(directory, 'objects'))).length, 1);
});

test('same-key repair replaces a quarantined object symlink without deleting its target', async (t) => {
  const { store, directory, file } = await fixture(t);
  const pkg = make(),
    source = await file(pkg);
  await store.install(pkg);
  const object = path.join(directory, 'objects', pkg.digest + '.teachshell-plugin');
  await fs.unlink(object);
  await fs.symlink(source, object);
  const repaired = await store.install(version('2.0.0'));
  assert.equal(repaired.manifest.version, '2.0.0');
  assert.equal(repaired.rollbackVersion, undefined);
  assert.equal(verifyPluginPackage(await fs.readFile(source)).digest, pkg.digest);
  await assert.rejects(fs.lstat(object), { code: 'ENOENT' });
});

test('failed atomic publication retains previous bytes and can be retried', async (t) => {
  const { store, directory } = await fixture(t);
  await store.install(make());
  const old = await fs.readFile(path.join(directory, 'registry.json'));
  const rename = fs.rename;
  let armed = true;
  t.mock.method(fs, 'rename', async (from: any, to: any) => {
    if (armed && path.basename(String(from)).startsWith('.install-')) {
      armed = false;
      throw new Error('injected rename failure');
    }
    return rename(from, to);
  });
  await assert.rejects(store.install(version('2.0.0')), /injected/);
  assert.deepEqual(await fs.readFile(path.join(directory, 'registry.json')), old);
  assert.equal((await store.list()).packages[0].manifest.version, '1.0.0');
  await store.install(version('2.0.0'));
  assert.equal((await store.list()).packages[0].manifest.version, '2.0.0');
});

test('post-rename directory flush failure restores the old package before reporting failure', async (t) => {
  const { store, directory } = await fixture(t);
  await store.install(make());
  if (process.platform === 'win32') return;
  const rename = fs.rename,
    open = fs.open;
  let published = false,
    armed = true;
  t.mock.method(fs, 'rename', async (from: any, to: any) => {
    await rename(from, to);
    if (path.basename(String(from)).startsWith('.install-')) published = true;
  });
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (String(args[0]) === directory && published && armed) {
      armed = false;
      handle.sync = async () => {
        throw new Error('injected directory sync failure');
      };
    }
    return handle;
  });
  await assert.rejects(store.install(version('2.0.0')), /injected/);
  assert.equal((await store.list()).packages[0].manifest.version, '1.0.0');
  await assert.rejects(fs.stat(path.join(directory, 'transaction.json')), { code: 'ENOENT' });
});

test('a failed commit-marker flush still restores the previous registry before rejecting', async (t) => {
  const { store, directory } = await fixture(t);
  await store.install(make());
  if (process.platform === 'win32') return;
  const unlink = fs.unlink,
    open = fs.open;
  let removed = false,
    armed = true;
  t.mock.method(fs, 'unlink', async (target: any) => {
    await unlink(target);
    if (path.basename(String(target)) === 'transaction.json') removed = true;
  });
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (String(args[0]) === directory && removed && armed) {
      armed = false;
      handle.sync = async () => {
        throw new Error('injected marker flush failure');
      };
    }
    return handle;
  });
  await assert.rejects(store.install(version('2.0.0')), /injected/);
  assert.equal((await store.list()).packages[0].manifest.version, '1.0.0');
});

test('publication refuses a concurrent index edit without rolling back the external edit', async (t) => {
  const { store, directory } = await fixture(t);
  await store.install(make());
  const index = path.join(directory, 'registry.json');
  const changed = JSON.parse(await fs.readFile(index, 'utf8'));
  changed.plugins[original.manifest.id].publisher.name = 'Externally changed';
  const expected = JSON.stringify(changed);
  const open = fs.open;
  let armed = true;
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (String(args[0]) === path.join(directory, 'transaction.json') && args[1] === 'wx' && armed) {
      armed = false;
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        await fs.writeFile(index, expected);
      };
    }
    return handle;
  });
  await assert.rejects(store.install(version('2.0.0')), /索引已被修改/);
  assert.equal(await fs.readFile(index, 'utf8'), expected);
  assert.equal((await store.list()).packages[0].manifest.version, '1.0.0');
});

test('interrupted index publication recovers its previous signed package before startup', async (t) => {
  const { store, directory, options } = await fixture(t);
  await store.install(make());
  const old = await fs.readFile(path.join(directory, 'registry.json'));
  await store.install(version('2.0.0'));
  const backup = '.rollback-' + randomUUID() + '.tmp';
  await fs.writeFile(path.join(directory, backup), old);
  await fs.writeFile(
    path.join(directory, 'transaction.json'),
    JSON.stringify({ formatVersion: 1, backup }),
  );
  const reopened = await PluginPackageStore.open(options);
  assert.equal((await reopened.list()).packages[0].manifest.version, '1.0.0');
  assert.equal((await fs.readdir(directory)).includes('transaction.json'), false);
});

test('tampered recovery paths never read or overwrite outside the package repository', async (t) => {
  const { directory, options, root } = await fixture(t);
  const external = path.join(root, 'outside');
  await fs.writeFile(external, 'retain');
  await fs.writeFile(
    path.join(directory, 'transaction.json'),
    JSON.stringify({ formatVersion: 1, backup: '../../outside' }),
  );
  await assert.rejects(PluginPackageStore.open(options), /恢复记录无效/);
  assert.equal(await fs.readFile(external, 'utf8'), 'retain');
});

test('queued same-version install cannot replay a review after another installation has completed', async (t) => {
  const { store } = await fixture(t);
  const first = store.install(make()),
    second = store.install(make());
  await first;
  await assert.rejects(second, /最高版本/);
  assert.equal((await store.list()).packages.length, 1);
});

test('CLI generates Ed25519 keys and signs the runnable school example without evaluating it', async (t) => {
  const { root } = await fixture(t);
  const cli = path.resolve('scripts/package-plugin.mjs'),
    privateKey = path.join(root, 'author.key'),
    publicKey = path.join(root, 'author.pub'),
    output = path.join(root, 'example.teachshell-plugin');
  const run = promisify(execFile);
  await run(process.execPath, [
    '--experimental-strip-types',
    cli,
    'keygen',
    '--private-key',
    privateKey,
    '--public-key',
    publicKey,
  ]);
  const generated = await run(process.execPath, [
    '--experimental-strip-types',
    cli,
    'pack',
    '--manifest',
    'plugin-sdk/examples/external-school/manifest.json',
    '--code',
    'plugin-sdk/examples/external-school/plugin.js',
    '--adapter',
    'plugin-sdk/examples/external-school/adapter.json',
    '--publisher',
    'Example author',
    '--private-key',
    privateKey,
    '--output',
    output,
  ]);
  assert.match(generated.stdout, /Self-signing proves key possession/);
  const pkg = verifyPluginPackage(await fs.readFile(output));
  assert.equal(pkg.manifest.id, 'example-school');
  assert.equal(pkg.adapter?.kind, 'timetable');
  assert.equal(pkg.publisher.publicKey, await fs.readFile(publicKey, 'utf8'));
  await assert.rejects(
    run(process.execPath, [
      '--experimental-strip-types',
      cli,
      'keygen',
      '--private-key',
      privateKey,
      '--public-key',
      publicKey,
    ]),
    /overwrite/,
  );
  if (process.platform !== 'win32') assert.equal((await fs.stat(privateKey)).mode & 0o777, 0o600);
});
