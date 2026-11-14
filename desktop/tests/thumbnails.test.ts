import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Repository } from '../electron/services/storage/repository.ts';
import { MaterialThumbnails } from '../electron/services/resource/thumbnails.ts';
const png = 'data:image/png;base64,aGVsbG8=';
test('thumbnail cache coalesces, invalidates changed bytes and rejects arbitrary IDs or wrong libraries', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-test-')),
    repo = await Repository.open(path.join(dir, 'lib'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const source = path.join(dir, 'demo.txt');
  await fs.writeFile(source, 'sample');
  await repo.importFiles([source], {});
  const id = repo.state.materials[0].id;
  let calls = 0;
  const service = new MaterialThumbnails(
    () => repo,
    async () => {
      calls++;
      return png;
    },
  );
  assert.deepEqual(await Promise.all([service.get(id, repo.root), service.get(id, repo.root)]), [
    png,
    png,
  ]);
  assert.equal(calls, 1);
  await fs.writeFile(await repo.resolveMaterial(id), 'changed data');
  assert.equal(await service.get(id, repo.root), png);
  assert.equal(calls, 2);
  await assert.rejects(service.get(id, dir), /切换/);
  await assert.rejects(service.get('unknown', repo.root));
});
test('late thumbnail replies cannot cross library switches and non-image replies are never sent', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-switch-')),
    first = await Repository.open(path.join(dir, 'a'), { create: true }),
    second = await Repository.open(path.join(dir, 'b'), { create: true });
  t.after(async () => {
    await first.close();
    await second.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const source = path.join(dir, 'demo.txt');
  await fs.writeFile(source, 'sample');
  await first.importFiles([source], {});
  const id = first.state.materials[0].id;
  let active = first,
    finish!: (s: string) => void,
    started!: () => void;
  const ready = new Promise<void>((r) => (started = r));
  const service = new MaterialThumbnails(
    () => active,
    () => {
      started();
      return new Promise<string>((r) => (finish = r));
    },
  );
  const task = service.get(id, first.root);
  await ready;
  active = second;
  finish(png);
  assert.equal(await task, null);
  active = first;
  const invalid = new MaterialThumbnails(
    () => active,
    async () => 'file:///secret',
  );
  assert.equal(await invalid.get(id, first.root), null);
});

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-race-')),
    repo = await Repository.open(path.join(dir, 'lib'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const source = path.join(dir, 'demo.txt');
  await fs.writeFile(source, 'initial document');
  await repo.importFiles([source], {});
  return { dir, repo, id: repo.state.materials[0].id };
}

function deferredGenerator() {
  let finish!: (data: string) => void,
    started!: () => void,
    calls = 0;
  const ready = new Promise<void>((resolve) => (started = resolve));
  return {
    ready,
    finish: (data: string) => finish(data),
    calls: () => calls,
    generate: async () => {
      if (++calls !== 1) return png;
      started();
      return new Promise<string>((resolve) => (finish = resolve));
    },
  };
}

test('restoring the same library rejects an old thumbnail and permits the restored generation', async (t) => {
  const { dir, repo, id } = await fixture(t),
    generator = deferredGenerator(),
    service = new MaterialThumbnails(() => repo, generator.generate),
    backup = path.join(dir, 'backup');
  await repo.backup(backup);
  const workspace = repo.workspaceID,
    request = service.get(id, repo.root);
  await generator.ready;
  await repo.restoreBackup(backup);
  service.clear();
  assert.notEqual(repo.workspaceID, workspace);
  generator.finish(png);
  assert.equal(await request, null);
  assert.equal(await service.get(id, repo.root), png);
  assert.equal(await service.get(id, repo.root), png);
  assert.equal(generator.calls(), 2);
});

test('a thumbnail generated while document bytes change is discarded before caching', async (t) => {
  const { repo, id } = await fixture(t),
    generator = deferredGenerator(),
    service = new MaterialThumbnails(() => repo, generator.generate),
    request = service.get(id, repo.root);
  await generator.ready;
  const file = await repo.resolveMaterial(id);
  await fs.writeFile(file, 'replacement bytes with a different size');
  generator.finish(png);
  assert.equal(await request, null);
  assert.equal(await service.get(id, repo.root), png);
  assert.equal(generator.calls(), 2);
});

test('removing a record during generation never returns its cover or blocks later thumbnail requests', async (t) => {
  const { dir, repo, id } = await fixture(t),
    generator = deferredGenerator(),
    service = new MaterialThumbnails(() => repo, generator.generate),
    request = service.get(id, repo.root);
  await generator.ready;
  await repo.removeMaterials([id]);
  generator.finish(png);
  await assert.rejects(request, /不存在/);
  const source = path.join(dir, 'next.txt');
  await fs.writeFile(source, 'next document');
  await repo.importFiles([source], {});
  assert.equal(await service.get(repo.state.materials[0].id, repo.root), png);
  assert.equal(generator.calls(), 2);
});
