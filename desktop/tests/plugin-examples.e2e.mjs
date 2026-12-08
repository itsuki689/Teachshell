/** Exercise the SDK's actual signed examples in an isolated application profile. */
import { _electron } from 'playwright';
import electron from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-examples-')));
const key = path.join(root, 'author.key');
const pack = (args) =>
  execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/package-plugin.mjs', ...args],
    { cwd: desktop, stdio: 'pipe' },
  );
const executable = process.env.TEACHSHELF_EXECUTABLE;
let app, page;

async function installExample(name) {
  const base = path.join(desktop, 'plugin-sdk/examples', name);
  const manifest = JSON.parse(await fs.readFile(path.join(base, 'manifest.json'), 'utf8'));
  const file = path.join(root, manifest.id + '.teachshell-plugin');
  const args = [
    'pack',
    '--manifest',
    path.join(base, 'manifest.json'),
    '--code',
    path.join(base, 'plugin.js'),
    '--private-key',
    key,
    '--publisher',
    'SDK example',
    '--output',
    file,
  ];
  if ((await fs.readdir(base)).includes('adapter.json'))
    args.push('--adapter', path.join(base, 'adapter.json'));
  pack(args);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, file);
  const plugins = await page.evaluate(() => window.teachshelf.installPlugin());
  assert.equal(plugins.find((p) => p.manifest.id === manifest.id)?.enabled, false);
  return manifest;
}

function grant(manifest, permissions) {
  return page.evaluate(
    ({ id, hosts, permissions }) =>
      window.teachshelf.setPluginPolicy(id, {
        enabled: true,
        hosts,
        permissions,
      }),
    { id: manifest.id, hosts: manifest.allowedHosts, permissions },
  );
}

try {
  pack(['keygen', '--private-key', key, '--public-key', key + '.pub']);
  app = await _electron.launch({
    executablePath: executable ?? electron,
    args: executable ? [] : [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: root },
  });
  page = await app.firstWindow();
  await page.locator('.app-body').waitFor();
  const school = await installExample('external-school');
  const { root: library } = await page.evaluate(() => window.teachshelf.snapshot());
  const scope = createHash('sha256').update(library).digest('hex');
  const storagePath = path.join(root, 'app-data/Plugins', scope, 'storage-' + school.id + '.json');
  const term = JSON.parse(
    await fs.readFile(path.join(desktop, 'tests/fixtures/other-school-timetable.json'), 'utf8'),
  );
  await app.evaluate(
    async ({ session }, { partition, term }) => {
      await session
        .fromPartition(partition)
        .protocol.handle(
          'https',
          () =>
            new Response(
              '<!doctype html><body><div data-timetable="' +
                JSON.stringify(term).replaceAll('&', '&amp;').replaceAll('"', '&quot;') +
                '"></div></body>',
              { headers: { 'content-type': 'text/html; charset=utf-8' } },
            ),
        );
    },
    { partition: 'teachshelf-' + scope.slice(0, 16) + '-' + school.id, term },
  );
  await grant(
    school,
    school.permissions.filter((p) => p !== 'storage'),
  );
  const preview = await page.evaluate(async (id) => {
    const school = (await window.teachshelf.listWebsiteAdapters()).find((a) => a.id === id);
    await window.teachshelf.openWebsite(school.entryURL, id);
    return window.teachshelf.inspectWebsite(id);
  }, school.id);
  assert.deepEqual(preview.data, term);
  assert.ok(preview.proposalID);
  const imported = await page.evaluate(
    (id) => window.teachshelf.importTimetable(id),
    preview.proposalID,
  );
  assert.equal(imported.summary.meetingsImported, 1);
  await assert.rejects(fs.access(storagePath), { code: 'ENOENT' });
  await grant(school, school.permissions);
  await page.evaluate((id) => window.teachshelf.retryPlugin(id), school.id);
  assert.equal(JSON.parse(await fs.readFile(storagePath, 'utf8')).activations, 1);
  console.log(
    'PASS official school example imports with timetable permissions alone and counts activations only when storage is granted',
  );
} finally {
  try {
    await app?.close();
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}
