import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applicationDataDirectory } from '../electron/services/storage/application-identity.ts';

for (const [portable, previousName] of [
  [false, 'teachshelf-desktop'],
  [false, 'techshell-desktop'],
  [true, 'TechshellData'],
] as const) {
  test(`name correction preserves ${previousName} data in place`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-identity-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const current = path.join(root, portable ? 'TeachshellData' : 'teachshell-desktop');
    const legacy = path.join(root, previousName);
    assert.equal(applicationDataDirectory(root, portable), current);
    assert.deepEqual(await fs.readdir(root), []);
    await fs.mkdir(legacy);
    const content = '{"libraryPath":"saved-library","model":"saved-model"}';
    await fs.writeFile(path.join(legacy, 'desktop-settings.json'), content);
    assert.equal(applicationDataDirectory(root, portable), legacy);
    assert.equal(await fs.readFile(path.join(legacy, 'desktop-settings.json'), 'utf8'), content);
    await assert.rejects(fs.stat(current), { code: 'ENOENT' });
    await fs.mkdir(current);
    await fs.writeFile(path.join(current, 'desktop-settings.json'), '{"model":"new-profile"}');
    assert.equal(applicationDataDirectory(root, portable), current);
    assert.equal(await fs.readFile(path.join(legacy, 'desktop-settings.json'), 'utf8'), content);
  });
}
