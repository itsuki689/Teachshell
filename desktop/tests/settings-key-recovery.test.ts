import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { SettingsService } from '../electron/services/storage/settings.ts';
import type { SettingsKeyOptions } from '../electron/services/storage/settings.ts';
async function fixture(t: TestContext, platform = 'darwin') {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'settings-key-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const secrets = new Map<string, string>(),
    calls: { op: string; interactive?: boolean }[] = [];
  let locked = false,
    failWrite = false;
  const options: SettingsKeyOptions = {
    platform,
    crypto: {
      async decryptStringAsync() {
        calls.push({ op: 'legacy-decrypt' });
        return { result: 'fixture-key', shouldReEncrypt: false };
      },
      async encryptStringAsync() {
        calls.push({ op: 'legacy-encrypt' });
        return Buffer.from('fixture-ciphertext');
      },
      async isAsyncEncryptionAvailable() {
        return true;
      },
      getSelectedStorageBackend() {
        return 'gnome_libsecret';
      },
    },
    ...(platform === 'darwin'
      ? {
          secret: (profile: string) => ({
            async read(interactive: boolean) {
              calls.push({ op: 'read', interactive });
              if (locked && !interactive) throw new Error('locked');
              return secrets.get(profile);
            },
            async write(value: string, interactive: boolean) {
              calls.push({ op: 'write', interactive });
              if (failWrite) throw new Error('write failed');
              secrets.set(profile, value);
            },
            async remove(interactive?: boolean) {
              calls.push({ op: 'remove', interactive });
              secrets.delete(profile);
            },
          }),
        }
      : {}),
  };
  const file = path.join(root, 'desktop-settings.json');
  await fs.writeFile(
    file,
    JSON.stringify({
      baseURL: 'https://example.test/v1',
      model: 'test',
      encryptedKey: Buffer.from('legacy').toString('base64'),
      keyEndpoint: 'https://example.test/v1/chat/completions',
    }),
  );
  return {
    root,
    file,
    options,
    secrets,
    calls,
    lock: () => {
      locked = true;
    },
    failWrite: () => {
      failWrite = true;
    },
  };
}
test('macOS startup never decrypts legacy credentials; explicit unlock migrates without writing plaintext', async (t) => {
  const f = await fixture(t),
    before = await fs.readFile(f.file),
    store = await new SettingsService(f.root, f.options).load();
  assert.deepEqual(f.calls, []);
  assert.equal(store.view().ai.needsUnlock, true);
  assert.deepEqual(await fs.readFile(f.file), before);
  await store.unlockKey();
  assert.equal(store.ai().apiKey, 'fixture-key');
  assert.equal(store.view().ai.needsUnlock, false);
  const json = JSON.parse(await fs.readFile(f.file, 'utf8'));
  assert.ok(json.aiKeyProfile);
  assert.equal(json.encryptedKey, undefined);
  assert.ok(!(await fs.readFile(f.file, 'utf8')).includes('fixture-key'));
  assert.deepEqual(f.calls, [{ op: 'legacy-decrypt' }, { op: 'write', interactive: false }]);
  const reopened = await new SettingsService(f.root, f.options).load();
  assert.equal(reopened.ai().apiKey, 'fixture-key');
  assert.deepEqual(f.calls.at(-1), { op: 'read', interactive: false });
});
test('locked keychain leaves credentials/config intact and explicit retry unlocks', async (t) => {
  const f = await fixture(t),
    first = await new SettingsService(f.root, f.options).load();
  await first.unlockKey();
  f.lock();
  const bytes = await fs.readFile(f.file),
    store = await new SettingsService(f.root, f.options).load();
  assert.equal(store.view().ai.hasKey, false);
  assert.equal(store.view().ai.hasStoredKey, true);
  assert.deepEqual(await fs.readFile(f.file), bytes);
  await store.unlockKey();
  assert.equal(store.view().ai.hasKey, true);
  assert.deepEqual(f.calls.at(-1), { op: 'read', interactive: true });
});
test('failed saves clean new secrets and retain old key; changing endpoint revokes the old credential', async (t) => {
  const f = await fixture(t),
    store = await new SettingsService(f.root, f.options).load();
  await store.unlockKey();
  const bytes = await fs.readFile(f.file),
    old = new Map(f.secrets);
  await assert.rejects(
    store.update(
      { apiKey: 'replacement' },
      {
        apply: async () => {
          throw new Error('service busy');
        },
        rollback: async () => {},
      },
    ),
    /busy/,
  );
  assert.deepEqual(f.secrets, old);
  assert.equal(store.ai().apiKey, 'fixture-key');
  assert.deepEqual(await fs.readFile(f.file), bytes);
  await store.update({ baseURL: 'https://other.test/v1' });
  assert.equal(store.ai().apiKey, '');
  assert.equal(f.secrets.size, 0);
  assert.equal(store.view().ai.hasStoredKey, false);
});
test('failed keychain write preserves legacy encrypted bytes and never falls back to plaintext', async (t) => {
  const f = await fixture(t);
  f.failWrite();
  const before = await fs.readFile(f.file),
    store = await new SettingsService(f.root, f.options).load();
  await assert.rejects(store.update({ apiKey: 'fixture-key' }), /write failed/);
  assert.deepEqual(await fs.readFile(f.file), before);
  assert.equal(store.view().ai.needsUnlock, true);
  assert.equal(f.secrets.size, 0);
});
test('Windows retains automatic DPAPI restore; Linux only accesses keyring on explicit retry', async (t) => {
  for (const platform of ['win32', 'linux']) {
    const f = await fixture(t, platform),
      store = await new SettingsService(f.root, f.options).load();
    assert.equal(f.calls.length, platform === 'win32' ? 1 : 0);
    if (platform === 'linux') await store.unlockKey();
    assert.equal(store.ai().apiKey, 'fixture-key');
  }
});

test('connection draft reuses only the matching unlocked credential and never changes saved settings', async (t) => {
  const f = await fixture(t),
    store = await new SettingsService(f.root, f.options).load();
  const input = {
    baseURL: 'https://example.test/v1',
    model: 'draft-model',
    reasoningDisabled: true,
  };
  const before = await fs.readFile(f.file);
  assert.throws(() => store.aiConnection(input), /解锁/);
  assert.equal(store.aiConnection({ ...input, apiKey: 'explicit-key' }).apiKey, 'explicit-key');
  assert.deepEqual(await fs.readFile(f.file), before);
  await store.unlockKey();
  const unlocked = await fs.readFile(f.file),
    saved = store.view();
  assert.equal(store.aiConnection(input).apiKey, 'fixture-key');
  assert.equal(
    store.aiConnection({ ...input, baseURL: 'https://example.test/v1/chat/completions/' }).apiKey,
    'fixture-key',
  );
  assert.equal(store.aiConnection({ ...input, baseURL: 'https://other.test/v1' }).apiKey, '');
  assert.equal(store.aiConnection({ ...input, baseURL: 'https://example.test/v2' }).apiKey, '');
  assert.equal(store.aiConnection({ ...input, apiKey: '' }).apiKey, '');
  assert.throws(() => store.aiConnection({ ...input, baseURL: 'http://remote.test/v1' }), /HTTPS/);
  assert.deepEqual(store.view(), saved);
  assert.deepEqual(await fs.readFile(f.file), unlocked);
});

test('reasoning preference persists and MCP token rotation applies atomically with rollback', async (t) => {
  const f = await fixture(t),
    store = await new SettingsService(f.root, f.options).load();
  assert.equal(store.view().ai.reasoningDisabled, false);
  await store.update({ reasoningDisabled: true });
  assert.equal(store.ai().reasoningDisabled, true);
  assert.equal((await new SettingsService(f.root, f.options).load()).ai().reasoningDisabled, true);
  const token = store.view().mcp.token,
    before = await fs.readFile(f.file);
  let applied: string | undefined, rolledBack: string | undefined;
  await assert.rejects(
    store.update(
      { mcpRotateToken: true },
      {
        apply: async (next) => {
          applied = next.mcp.token;
          throw new Error('restart failed');
        },
        rollback: async (old) => {
          rolledBack = old.mcp.token;
        },
      },
    ),
    /restart failed/,
  );
  assert.notEqual(applied, token);
  assert.equal(rolledBack, token);
  assert.equal(store.view().mcp.token, token);
  assert.deepEqual(await fs.readFile(f.file), before);
  await store.update({ mcpRotateToken: true });
  assert.notEqual(store.view().mcp.token, token);
  assert.match(store.view().mcp.token!, /^[a-f0-9]{64}$/);
  assert.equal(
    (await new SettingsService(f.root, f.options).load()).view().mcp.token,
    store.view().mcp.token,
  );
});
