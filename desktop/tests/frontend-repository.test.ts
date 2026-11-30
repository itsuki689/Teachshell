import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Repository } from '../electron/services/storage/repository.ts';

test('external relinking preserves material identity, metadata and associations without modifying files', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'frontend-repository-')));
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = path.join(root, 'old.txt'),
    replacement = path.join(root, 'relocated.txt');
  await fs.writeFile(source, 'original');
  await repo.createCourse({ name: '数据库' });
  const course = repo.state.courses[0];
  await repo.importFiles([source], { courseID: course.id, copy: false });
  const material = repo.state.materials[0];
  await repo.updateMaterial(material.id, {
    title: '课程笔记',
    notes: '保留笔记',
    isFavorite: true,
  });
  await fs.rename(source, replacement);
  await repo.sync();
  assert.equal(repo.state.materials[0].isMissing, true);
  await repo.relinkMaterial(material.id, replacement);
  const updated = repo.state.materials[0];
  assert.equal(updated.id, material.id);
  assert.equal(updated.courseID, course.id);
  assert.equal(updated.notes, '保留笔记');
  assert.equal(updated.isFavorite, true);
  assert.equal(updated.title, '课程笔记');
  assert.equal(updated.isMissing, undefined);
  assert.equal(await fs.readFile(replacement, 'utf8'), 'original');
  assert.equal(await repo.resolveMaterial(material.id), replacement);
  await assert.rejects(() => repo.relinkMaterial(material.id, root), /请选择文件/);
});

test('material reorder writes metadata only and rejects cross-folder ordering', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'frontend-order-')));
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  t.after(async () => {
    await repo.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await repo.createCourse({ name: '课程' });
  const course = repo.state.courses[0];
  for (const name of ['a', 'b']) {
    const file = path.join(root, name + '.txt');
    await fs.writeFile(file, name);
    await repo.importFiles([file], { courseID: course.id });
  }
  const [a, b] = repo.state.materials;
  const paths = repo.state.materials.map((m) => m.storedPath);
  await repo.reorderMaterials([a.id], b.id);
  assert.ok(repo.state.materials[0].customOrder! < repo.state.materials[1].customOrder!);
  assert.deepEqual(
    repo.state.materials.map((m) => m.storedPath),
    paths,
  );
  await repo.createFolder({ name: '另一个目录', courseID: course.id });
  await repo.moveMaterials([b.id], course.id, repo.state.materialFolders[0].id);
  await assert.rejects(() => repo.reorderMaterials([a.id, b.id]), /同一文件夹/);
});
