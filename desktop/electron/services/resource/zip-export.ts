import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import type { Repository } from '../storage/repository.ts';
import type { LibraryState, Material } from '../../../shared/model.ts';
import { compareMaterials } from '../../../shared/ordering.ts';
import { assertID } from '../../../shared/model.ts';
import { component, identity, safeExternal } from '../filesystem/paths.ts';
import { digestFile } from '../storage/atomic.ts';
const folded = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Native grouping: one course omits its outer course folder; mixed selections include IDs. */
export function zipEntries(state: LibraryState, ids: string[]) {
  if (!ids.length || ids.length > 5000 || new Set(ids).size !== ids.length)
    throw new Error('请选择 1 至 5000 份不同资料');
  const records = ids.map((id) => {
    assertID(id);
    const m = state.materials.find((m) => m.id === id);
    if (!m) throw new Error('资料不存在');
    return m;
  });
  records.sort((a, b) => compareMaterials(a, b, 'custom'));
  const multiple = new Set(records.map((m) => m.courseID)).size > 1,
    used = new Set<string>();
  const folders = new Map(state.materialFolders.map((f) => [f.id, f]));
  // Distinct folders whose names collide after normalization must remain distinct.
  const folderNames = new Map<string, string>(),
    namesByParent = new Map<string, Set<string>>();
  function folderPath(
    id: string | undefined,
    courseID: string | undefined,
    visiting = new Set<string>(),
  ): string[] {
    if (!id) return [];
    if (visiting.has(id)) throw new Error('文件夹层级包含循环');
    visiting.add(id);
    const folder = folders.get(id);
    if (!folder || folder.courseID !== courseID) throw new Error('文件夹分组已变化');
    const parents = folderPath(folder.parentID, courseID, visiting);
    let name = folderNames.get(id);
    if (!name) {
      const group = courseID + ':' + folder.parentID,
        names = namesByParent.get(group) ?? new Set<string>();
      const base = component(folder.name);
      name = base;
      for (let i = 2; names.has(folded(name)); i++) name = `${base} (${i})`;
      names.add(folded(name));
      namesByParent.set(group, names);
      folderNames.set(id, name);
    }
    return [...parents, name];
  }
  return records.map((material) => {
    const directory = ['课程资料'];
    if (multiple)
      directory.push(
        component(state.courses.find((c) => c.id === material.courseID)?.name ?? '未分类') +
          ` [${material.courseID ?? '未分类'}]`,
      );
    directory.push(...folderPath(material.folderID, material.courseID));
    const name = component(material.originalName, 218),
      ext = path.posix.extname(name),
      stem = name.slice(0, name.length - ext.length);
    let entry = [...directory, name].join('/');
    for (let i = 2; used.has(folded(entry)); i++)
      entry = [...directory, `${stem} (${i})${ext}`].join('/');
    used.add(folded(entry));
    return { material, entry };
  });
}
/** Snapshot metadata under the queue; copying/hashing/compression never holds it.
 * No destination overwrite: publishing uses an exclusive link on the same volume. */
export async function exportMaterialZip(repo: Repository, ids: string[], destination: string) {
  const target = await safeExternal(destination, true),
    relative = path.relative(repo.root, target);
  if (
    !/\.zip$/i.test(target) ||
    relative === '' ||
    (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
  )
    throw new Error('请选择资料库以外的 ZIP 路径');
  const entries = await repo.withWorkspace(async (state) => {
    const entries = zipEntries(state, ids);
    return Promise.all(
      entries.map(async ({ material, entry }) => ({
        material,
        entry,
        source: await repo.resolveMaterial(material.id),
      })),
    );
  });
  const stage = await fs.mkdtemp(path.join(path.dirname(target), '.teachshell-export-'));
  const prepared: {
    material: Material;
    source: string;
    identity: string;
    hash: string;
    size: number;
    mtime: number;
  }[] = [];
  try {
    const payloads: { file: string; entry: string; mtime: Date }[] = [];
    const archive = path.join(stage, 'export.zip');
    // Prepare stable copies before giving them to the compressor. All hashing and
    // compression is streamed/off-thread, including large PDF/video selections.
    for (const [i, item] of entries.entries()) {
      const source = await safeExternal(item.source),
        before = await fs.stat(source),
        payload = path.join(stage, String(i));
      if (!before.isFile()) throw new Error('导出源不是普通文件');
      const hash = await digestFile(source);
      await fs.copyFile(source, payload, fs.constants.COPYFILE_EXCL);
      const after = await fs.stat(await safeExternal(source));
      if (
        identity(before) !== identity(after) ||
        before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs ||
        (await digestFile(payload)) !== hash
      )
        throw new Error('导出期间源文件发生变化，请重试');
      prepared.push({
        material: item.material,
        source,
        identity: identity(before),
        hash,
        size: before.size,
        mtime: before.mtimeMs,
      });
      payloads.push({ file: payload, entry: item.entry, mtime: before.mtime });
    }
    const zip = new ZipFile();
    const stream = createWriteStream(archive, { flags: 'wx', mode: 0o600 });
    // yazl emits source errors on ZipFile rather than its output stream.
    zip.on('error', (error) => stream.destroy(error));
    const writing = pipeline(zip.outputStream, stream);
    for (const item of payloads)
      zip.addFile(item.file, item.entry, { mtime: item.mtime, mode: 0o100600 });
    zip.end();
    await writing;
    for (const item of prepared) {
      if ((await repo.resolveMaterial(item.material.id)) !== item.source)
        throw new Error('导出期间资料被移动，请重试');
      const stat = await fs.stat(await safeExternal(item.source));
      if (
        identity(stat) !== item.identity ||
        stat.size !== item.size ||
        stat.mtimeMs !== item.mtime ||
        (await digestFile(item.source)) !== item.hash
      )
        throw new Error('导出期间源文件发生变化，请重试');
    }
    const handle = await fs.open(archive, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await safeExternal(target, true);
    try {
      await fs.link(archive, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error('目标 ZIP 已存在，未覆盖；请另选文件名');
      throw error;
    }
    return { exported: entries.length, destination: target };
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
