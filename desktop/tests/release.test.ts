import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { exists, restoreBundle, saveBundle } from '../scripts/macos-bundle.mjs';
import {
  expectedReleaseFiles,
  mergeReleaseManifests,
  releaseTargets,
} from '../scripts/release-manifest.mjs';
const version = '0.3.8',
  commit = 'a'.repeat(40);

test('macOS backup removes the recognizable bundle layout and restores it intact', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-backup-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  for (const name of ['Teachshell.app', 'Techshell.app']) {
    const app = path.join(folder, name);
    const backup = app + '.backup';
    const plist = path.join(app, 'Contents', 'Info.plist');
    await fs.mkdir(path.dirname(plist), { recursive: true });
    await fs.writeFile(plist, name);
    const before = await fs.stat(plist);
    await saveBundle(app, backup);
    assert.equal(await exists(app), false);
    assert.equal(await exists(path.join(backup, 'Contents')), false);
    assert.equal(
      await fs.readFile(path.join(backup, 'Contents.saved', 'Info.plist'), 'utf8'),
      name,
    );
    await restoreBundle(backup, app);
    assert.equal(await exists(backup), false);
    assert.equal((await fs.stat(plist)).ino, before.ino);
    assert.equal(await fs.readFile(plist, 'utf8'), name);
  }
});

test('macOS backup and rollback refuse collisions without replacing existing files', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-collision-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const app = path.join(folder, 'Teachshell.app');
  const backup = app + '.backup';
  await fs.mkdir(path.join(app, 'Contents'), { recursive: true });
  await fs.mkdir(backup);
  await assert.rejects(saveBundle(app, backup), /Refusing to overwrite/);
  await fs.rmdir(backup);
  await fs.mkdir(path.join(app, 'Contents.saved'));
  await assert.rejects(saveBundle(app, backup), /Refusing to overwrite/);
  await fs.rmdir(path.join(app, 'Contents.saved'));
  await saveBundle(app, backup);
  await fs.mkdir(app);
  await assert.rejects(restoreBundle(backup, app), /Refusing to overwrite/);
  assert.ok(await exists(path.join(backup, 'Contents.saved')));
  assert.deepEqual(await fs.readdir(app), []);
});

const manifests = () =>
  releaseTargets.map((t) => ({
    ...t,
    version,
    commit,
    verified: true,
    artifacts: expectedReleaseFiles(version, t.platform, t.arch).map((name) => ({
      name,
      size: 100,
      sha256: 'b'.repeat(64),
    })),
  }));
test('release requires Windows installer and portable plus Apple Silicon Mac archives', () => {
  const merged = mergeReleaseManifests(manifests(), version, commit);
  assert.deepEqual(merged.targets.flatMap((t) => t.artifacts.map((a) => a.name)).sort(), [
    'Teachshell-0.3.8-mac-arm64.dmg',
    'Teachshell-0.3.8-mac-arm64.zip',
    'Teachshell-0.3.8-win-x64-portable.exe',
    'Teachshell-0.3.8-win-x64.exe',
  ]);
  assert.throws(() => expectedReleaseFiles(version, 'darwin', 'x64'), /Unsupported release target/);
  const intel = manifests();
  intel[0].arch = 'x64';
  assert.throws(() => mergeReleaseManifests(intel, version, commit), /Unsupported release target/);
});
test('macOS packaging rejects Intel and universal targets before accessing the helper', async () => {
  const require = createRequire(import.meta.url);
  const beforePack = require('../scripts/before-pack.cjs');
  const { Arch } = require('builder-util');
  for (const arch of [Arch.x64, Arch.universal])
    await assert.rejects(
      () => beforePack({ electronPlatformName: 'darwin', arch }),
      /Apple Silicon/,
    );
  await beforePack({ electronPlatformName: 'win32', arch: Arch.x64 });
});
test('publication refuses missing, duplicated, stale or unverified targets', () => {
  const noPortable = manifests();
  noPortable[1].artifacts.pop();
  assert.throws(() => mergeReleaseManifests(noPortable, version, commit));
  assert.throws(() => mergeReleaseManifests(manifests().slice(1), version, commit));
  const duplicates = manifests();
  duplicates[1] = duplicates[0];
  assert.throws(() => mergeReleaseManifests(duplicates, version, commit));
  for (const patch of [
    { version: '0.3.7' },
    { commit: 'c'.repeat(40) },
    { verified: false },
    { platform: 'linux' },
  ]) {
    const input = manifests();
    Object.assign(input[0], patch);
    assert.throws(() => mergeReleaseManifests(input, version, commit));
  }
});
test('publication refuses unsafe names, empty installers and invalid digests', () => {
  for (const patch of [{ name: '../other.exe' }, { size: 0 }, { sha256: 'invalid' }]) {
    const input = manifests();
    Object.assign(input[0].artifacts[0], patch);
    assert.throws(() => mergeReleaseManifests(input, version, commit));
  }
  for (const version of ['../0.3.8', '0.3.8-rc', 'latest'])
    assert.throws(() => expectedReleaseFiles(version, 'darwin', 'arm64'));
});

test('release collection publishes only correctly named assets and rejects changed payloads', async (t) => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-release-alias-'));
  t.after(() => fs.rm(output, { recursive: true, force: true }));
  const metadata = createRequire(import.meta.url)('../package.json');
  const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  for (const target of releaseTargets) {
    const artifacts = [];
    for (const name of expectedReleaseFiles(metadata.version, target.platform, target.arch)) {
      const bytes = Buffer.from('Synthetic archive fixture: ' + name);
      await fs.writeFile(path.join(output, name), bytes);
      artifacts.push({
        name,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    await fs.writeFile(
      path.join(output, `manifest-${target.platform}-${target.arch}.json`),
      JSON.stringify({
        ...target,
        version: metadata.version,
        commit: source,
        verified: true,
        artifacts,
      }),
    );
  }
  const collect = () =>
    execFileSync(process.execPath, ['scripts/collect-release.mjs', output], { stdio: 'pipe' });
  collect();
  collect(); // Publishing retries keep the same verified artifact set.
  const manifest = JSON.parse(
    await fs.readFile(path.join(output, 'release-manifest.json'), 'utf8'),
  );
  assert.equal(manifest.compatibilityAliases, undefined);
  const assets = manifest.targets.flatMap((target) => target.artifacts);
  assert.equal(assets.length, 4);
  assert.ok(assets.every((asset) => asset.name.startsWith('Teachshell-')));
  assert.equal(
    (await fs.readFile(path.join(output, 'SHA256SUMS.txt'), 'utf8')).trim().split('\n').length,
    4,
  );
  assert.ok(!(await fs.readdir(output)).some((name) => name.startsWith('Techshell-')));
  await fs.writeFile(path.join(output, assets[0].name), 'tampered');
  assert.throws(collect, /Artifact changed/);
});
