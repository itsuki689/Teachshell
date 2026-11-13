import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'key-recovery-ui-')));
await fs.mkdir(path.join(root, 'app-data'));
const config = path.join(root, 'app-data', 'desktop-settings.json'),
  log = path.join(root, 'helper-log.jsonl'),
  secrets = path.join(root, 'fixture-secrets.json');
await fs.writeFile(
  config,
  JSON.stringify({
    baseURL: 'https://example.test/v1',
    model: 'fixture-model',
    encryptedKey: Buffer.from('invalid-fixture-ciphertext').toString('base64'),
  }),
);
const before = await fs.readFile(config),
  helper = path.join(root, 'fixture-keychain');
await fs.writeFile(
  helper,
  `#!/usr/bin/env node
const fs=require('fs');let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{const r=JSON.parse(input),file=${JSON.stringify(secrets)};let values={};try{values=JSON.parse(fs.readFileSync(file,'utf8'));}catch{};fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({operation:r.operation,purpose:r.purpose,interactive:r.allowInteraction})+'\\n');if(r.operation==='write')values[r.profile]=r.data;if(r.operation==='remove')delete values[r.profile];fs.writeFileSync(file,JSON.stringify(values));process.stdout.write(JSON.stringify({ok:true,...(r.operation==='read'?{data:values[r.profile]}:{})}));});`,
  { mode: 0o700 },
);
let app, page;
const errors = [];
try {
  app = await _electron.launch({
    executablePath: process.env.TEACHSHELF_EXECUTABLE || electron,
    args: process.env.TEACHSHELF_EXECUTABLE ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root, TEACHSHELF_TEST_KEYCHAIN_HELPER: helper },
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.waitForSelector('.app-body');
  const startup = JSON.parse(await fs.readFile(config, 'utf8'));
  for (const [key, value] of Object.entries(JSON.parse(before.toString())))
    assert.deepEqual(startup[key], value);
  assert.equal(startup.aiKeyProfile, undefined);
  if (process.platform === 'darwin') await assert.rejects(fs.stat(log), { code: 'ENOENT' });
  await app.evaluate(({ safeStorage }) => {
    safeStorage.decryptStringAsync = async () => ({
      result: 'fixture-secret-key',
      shouldReEncrypt: false,
    });
  });
  await page.locator('[data-toolbar-action="settings"]').click();
  await page.getByRole('tab', { name: 'AI 助手', exact: true }).click();
  await page.getByRole('button', { name: '解锁已有密钥', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '移除密钥', exact: true }).isVisible(), true);
  await page.getByRole('button', { name: '解锁已有密钥', exact: true }).click();
  await page
    .getByRole('button', { name: '解锁已有密钥', exact: true })
    .waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.teachshelf.settings())).ai.hasKey, true);
  assert.equal(await page.getByLabel('API 密钥', { exact: true }).inputValue(), '');
  const stored = JSON.parse(await fs.readFile(config, 'utf8'));
  assert.ok(!JSON.stringify(stored).includes('fixture-secret-key'));
  if (process.platform === 'darwin') {
    assert.ok(stored.aiKeyProfile);
    const entries = (await fs.readFile(log, 'utf8'))
      .trim()
      .split('\\n')
      .map((s) => JSON.parse(s));
    assert.deepEqual(entries, [{ operation: 'write', purpose: 'ai-key', interactive: false }]);
  }
  await page.getByRole('button', { name: '移除密钥', exact: true }).click();
  await page
    .getByRole('dialog', { name: '移除已保存的 API 密钥？', exact: true })
    .getByRole('button', { name: '移除密钥', exact: true })
    .click();
  await page.getByRole('button', { name: '移除密钥', exact: true }).waitFor({ state: 'hidden' });
  assert.equal((await page.evaluate(() => window.teachshelf.settings())).ai.hasStoredKey, false);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Legacy key stays untouched at startup; explicit unlock and removal use real guarded IPC without plaintext persistence',
  );
} finally {
  if (app) {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()))
      .catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.rm(root, { recursive: true, force: true });
}
