import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Repository, copyLibrary } from '../electron/services/storage/repository.ts';
import { legacyWebsiteFixture } from './fixtures/legacy-website.ts';
import { installMaterialVersionIPC } from '../electron/main/material-version-ipc.ts';
async function setup(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'legacy-website-')));
  const f = await legacyWebsiteFixture(root);
  t.after(async () => {
    await f.repo.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, ...f };
}
test('legacy website metadata, plans and file bytes survive sync and restart after import removal', async (t) => {
  const f = await setup(t),
    before = JSON.parse(JSON.stringify(f.repo.state));
  await f.repo.sync();
  await f.repo.close();
  const reopened = await Repository.open(f.repo.root);
  try {
    assert.deepEqual(reopened.state, before);
    assert.equal(await fs.readFile(await reopened.resolveMaterial(f.first), 'utf8'), 'version one');
    assert.equal(
      await fs.readFile(await reopened.resolveMaterial(f.current), 'utf8'),
      'version two',
    );
    assert.equal((await reopened.listMaterialVersions(f.current)).versions.length, 2);
  } finally {
    await reopened.close();
  }
});
test('offline restoration retains both originals and updates active plan references', async (t) => {
  const f = await setup(t);
  const paths = await Promise.all([f.first, f.current].map((id) => f.repo.resolveMaterial(id)));
  const result = await f.repo.restoreMaterialVersion(
    f.current,
    f.first,
    f.repo.snapshot().revision,
  );
  assert.equal(
    await fs.readFile(await f.repo.resolveMaterial(result.materialID), 'utf8'),
    'version one',
  );
  assert.equal(await fs.readFile(paths[0], 'utf8'), 'version one');
  assert.equal(await fs.readFile(paths[1], 'utf8'), 'version two');
  assert.equal(f.repo.state.materials.length, 3);
  assert.deepEqual(f.repo.state.tasks[0].materialIDs, [result.materialID]);
  assert.equal(f.repo.state.tasks[0].content, '保留人工备注');
  assert.equal(f.repo.state.teachingConnections[0].retainedUnknownMetadata, 'must survive');
  await f.repo.sync();
  assert.equal((await f.repo.listMaterialVersions(f.first)).currentID, result.materialID);
  if (process.env.TEACHSHELF_MATERIAL_ROUNDTRIP)
    await fs.writeFile(process.env.TEACHSHELF_MATERIAL_ROUNDTRIP, JSON.stringify(f.repo.state));
});
test('disconnected legacy history remains recoverable with no website connection', async (t) => {
  const f = await setup(t);
  await f.repo.mutate((s) => {
    s.teachingConnections = [];
  });
  const result = await f.repo.restoreMaterialVersion(f.current, f.first);
  assert.equal(
    await fs.readFile(await f.repo.resolveMaterial(result.materialID), 'utf8'),
    'version one',
  );
  assert.equal(f.repo.state.teachingConnections.length, 0);
});
test('failed history write rolls back without losing originals', async (t) => {
  const f = await setup(t),
    before = f.repo.state;
  await fs.rm(path.join(f.repo.root, 'library.json.bak'));
  await fs.mkdir(path.join(f.repo.root, 'library.json.bak'));
  await assert.rejects(f.repo.restoreMaterialVersion(f.current, f.first));
  assert.deepEqual(f.repo.state, before);
  assert.equal(await fs.readFile(await f.repo.resolveMaterial(f.current), 'utf8'), 'version two');
  assert.equal(await fs.readFile(await f.repo.resolveMaterial(f.first), 'utf8'), 'version one');
});
test('version approval binds the observed revision and identity even for an identical copied library', async (t) => {
  const f = await setup(t);
  let active = f.repo;
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const clear = installMaterialVersionIPC({
    repository: () => active,
    handle: (name, schema, fn) =>
      handlers.set(name, (...args) => fn(...(schema.parse(args) as any[]))),
  });
  assert.deepEqual([...handlers.keys()], ['listMaterialVersions', 'restoreMaterialVersion']);
  const list = (await handlers.get('listMaterialVersions')!(f.current)) as any;
  await f.repo.updateMaterial(f.current, { notes: 'concurrent note' });
  await assert.rejects(
    async () =>
      handlers.get('restoreMaterialVersion')!(f.current, f.first, list.revision, list.proposalID),
    /资料库已变化/,
  );
  const fresh = (await handlers.get('listMaterialVersions')!(f.current)) as any;
  await copyLibrary(f.repo.root, path.join(f.root, 'copy'), true);
  const copied = await Repository.open(path.join(f.root, 'copy'));
  try {
    active = copied;
    assert.equal(copied.snapshot().revision, fresh.revision);
    await assert.rejects(
      async () =>
        handlers.get('restoreMaterialVersion')!(
          f.current,
          f.first,
          fresh.revision,
          fresh.proposalID,
        ),
      /资料库或版本审核已变化/,
    );
    active = f.repo;
    clear();
    await assert.rejects(
      async () =>
        handlers.get('restoreMaterialVersion')!(
          f.current,
          f.first,
          fresh.revision,
          fresh.proposalID,
        ),
      /资料库或版本审核已变化/,
    );
  } finally {
    await copied.close();
  }
});
test('documented other-school JSON imports offline without Moodle services', async (t) => {
  const f = await setup(t);
  const input = JSON.parse(
    await fs.readFile(new URL('./fixtures/other-school-timetable.json', import.meta.url), 'utf8'),
  );
  await f.repo.importTimetable(input);
  const term = f.repo.state.timetableTerms[0] as any;
  assert.equal(term.name, '示例学校 2026 秋季');
  assert.equal(term.meetings[0].weekday, 1);
  assert.equal(term.meetings[0].startSection, 3);
  assert.equal(term.meetings[0].sectionCount, 2);
  assert.deepEqual(term.meetings[0].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
  const id = term.meetings[0].id;
  await f.repo.importTimetable(input);
  assert.equal((f.repo.state.timetableTerms[0] as any).meetings[0].id, id);
});
