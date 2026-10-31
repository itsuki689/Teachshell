import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LibraryState, Material, SwiftDate } from '../../../shared/model.ts';
import { assertID, dateMs, swiftNow } from '../../../shared/model.ts';
import {
  component,
  exists,
  folderDirectory,
  materialPath,
  safeExternal,
  safePath,
} from '../filesystem/paths.ts';
import { digestFile } from '../storage/atomic.ts';
import type { FileOp } from '../storage/atomic.ts';
import { teachingConnections, validateTeachingConnections } from './legacy-teaching.ts';
import type { TeachingConnection } from './legacy-teaching.ts';

export interface MaterialVersion {
  id: string;
  title: string;
  originalName: string;
  addedAt: SwiftDate;
  size: number;
  isCurrent: boolean;
  isMissing: boolean;
  digest?: string;
}
export interface MaterialVersions {
  sourcePath: string;
  currentID?: string;
  versions: MaterialVersion[];
}
interface VersionMetadata {
  role: 'current' | 'history';
  digest?: string;
  restoredFrom?: string;
  previousID?: string;
  archivedAt?: number;
}
const uuid = () => randomUUID().toUpperCase();
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function saveConnection(state: LibraryState, connection: TeachingConnection) {
  state.teachingConnections[state.teachingConnections.findIndex((c) => c.id === connection.id)] =
    connection;
  validateTeachingConnections(state);
}
function teachingFolder(
  parts: [string, string][],
  connection: TeachingConnection,
  state: LibraryState,
): string | undefined {
  let parent: string | undefined;
  for (const [key, raw] of parts) {
    const mapped = connection.folders.find((f) => f.key === key);
    if (mapped) {
      const folder = state.materialFolders.find(
        (f) => f.id === mapped.localID && f.courseID === connection.courseID,
      );
      if (folder && !folder.isMissing) parent = folder.id;
      continue; // User-dissolved or missing folders are not silently recreated.
    }
    const name = component(raw, 100),
      siblings = state.materialFolders.filter(
        (f) => f.courseID === connection.courseID && f.parentID === parent && !f.isMissing,
      );
    const claimed = new Set(
      [...teachingConnections(state).flatMap((c) => c.folders), ...connection.folders]
        .filter((f) => f.key !== 'root' && f.key !== 'history' && !f.key.startsWith('section:'))
        .map((f) => f.localID),
    );
    const shared = key === 'root' || key === 'history' || key.startsWith('section:');
    const existing = siblings.find(
      (f) => fold(f.name) === fold(name) && (shared || !claimed.has(f.id)),
    );
    let unique = name;
    for (let n = 2; !existing && siblings.some((f) => fold(f.name) === fold(unique)); n++)
      unique = `${name} (${n})`;
    const folder = existing ?? {
      id: uuid(),
      courseID: connection.courseID,
      parentID: parent,
      name: unique,
      createdAt: swiftNow(),
    };
    if (!existing) state.materialFolders.push(folder);
    parent = folder.id;
    connection.folders.push({ key, localID: parent });
  }
  return parent;
}
async function ensureDirectories(root: string, relative: string, ops: FileOp[]) {
  const parts = relative.split('/');
  for (let n = 2; n <= parts.length; n++) {
    const to = parts.slice(0, n).join('/');
    if (ops.some((op) => op.to === to)) continue;
    const file = await safePath(root, to);
    if (await exists(file)) {
      if (!(await fs.lstat(file)).isDirectory()) throw new Error('资料目标目录被文件占用：' + to);
    } else ops.push({ kind: 'mkdir', to });
  }
}
async function immutableTarget(
  root: string,
  state: LibraryState,
  material: Material,
  ops: FileOp[],
): Promise<string> {
  delete material.storageDirectory;
  delete material.storageName;
  let target = materialPath(state, material);
  // Existing unindexed files are retained even if they occupy an old UUID path.
  if ((await exists(await safePath(root, target))) || ops.some((op) => op.to === target)) {
    material.storageName = `${uuid()}-${component(material.originalName, 180)}`;
    target = materialPath(state, material);
  }
  await ensureDirectories(root, path.posix.dirname(target), ops);
  return target;
}
function replaceActiveReferences(state: LibraryState, before: string, after: string) {
  for (const task of state.tasks)
    if (task.archivedAt == null) {
      task.materialIDs = [...new Set(task.materialIDs.map((id) => (id === before ? after : id)))];
      for (const exception of task.exceptions ?? []) {
        const details = exception.details as { materialIDs?: string[] } | undefined;
        if (Array.isArray(details?.materialIDs))
          details.materialIDs = [
            ...new Set(details.materialIDs.map((id) => (id === before ? after : id))),
          ];
      }
    }
}
async function materialFile(root: string, material: Material): Promise<string | undefined> {
  if (material.isMissing) return;
  const file = material.isManaged
    ? await safePath(root, material.storedPath)
    : await safeExternal(material.storedPath);
  if (!(await exists(file))) return;
  if (!(await fs.lstat(file)).isFile()) throw new Error('资料不是普通文件');
  return file;
}
async function archiveCurrent(
  root: string,
  state: LibraryState,
  old: Material,
  connection: TeachingConnection | undefined,
  ops: FileOp[],
  currentFile: string | undefined,
  currentHash: string | undefined,
) {
  let history = connection
    ? teachingFolder(
        [
          ['root', '教学网站'],
          ['history', '历史版本'],
        ],
        connection,
        state,
      )
    : undefined;
  if (!connection) {
    let parent: string | undefined;
    for (const name of ['教学网站', '历史版本']) {
      let folder = state.materialFolders.find(
        (f) =>
          f.courseID === old.courseID && f.parentID === parent && f.name === name && !f.isMissing,
      );
      if (!folder) {
        folder = {
          id: uuid(),
          courseID: old.courseID,
          parentID: parent,
          name,
          createdAt: swiftNow(),
        };
        state.materialFolders.push(folder);
      }
      parent = folder.id;
    }
    history = parent;
  }
  if (currentFile) {
    // The old path is retained as an unindexed recovery copy. Only the version
    // record is repointed to a new immutable file, never moving user bytes.
    const archived = { ...old, folderID: history, isManaged: true, isMissing: false };
    archived.storedPath = await immutableTarget(root, state, archived, ops);
    ops.push({ kind: 'copy', from: currentFile, to: archived.storedPath, sourceHash: currentHash });
    Object.assign(old, archived);
    if (!('storageDirectory' in archived)) delete old.storageDirectory;
    if (!('storageName' in archived)) delete old.storageName;
    delete old.isMissing;
    old.size = (await fs.stat(currentFile)).size;
  }
  old.teachingVersion = {
    role: 'history',
    digest: currentHash,
    archivedAt: swiftNow(),
  } satisfies VersionMetadata;
}
export function materialVersions(state: LibraryState, materialID: string): MaterialVersions {
  assertID(materialID);
  const selected = state.materials.find((m) => m.id === materialID.toUpperCase());
  if (!selected || !selected.sourcePath.startsWith('teaching://'))
    throw new Error('此资料没有教学网站版本记录');
  const records = state.materials.filter((m) => m.sourcePath === selected.sourcePath),
    ids = new Set(records.map((m) => m.id));
  const linked = teachingConnections(state)
    .flatMap((c) => c.items)
    .find((i) => !i.ignored && i.localID && ids.has(i.localID));
  const current =
    linked?.localID ??
    records
      .filter((m) => (m.teachingVersion as VersionMetadata | undefined)?.role === 'current')
      .sort((a, b) => dateMs(b.addedAt) - dateMs(a.addedAt))[0]?.id ??
    [...records].sort((a, b) => dateMs(b.addedAt) - dateMs(a.addedAt))[0]?.id;
  return {
    sourcePath: selected.sourcePath,
    currentID: current,
    versions: records
      .map((m) => ({
        id: m.id,
        title: m.title,
        originalName: m.originalName,
        addedAt: m.addedAt,
        size: m.size,
        isCurrent: m.id === current,
        isMissing: !!m.isMissing,
        digest: (m.teachingVersion as VersionMetadata | undefined)?.digest,
      }))
      .sort(
        (a, b) =>
          Number(b.isCurrent) - Number(a.isCurrent) || dateMs(b.addedAt) - dateMs(a.addedAt),
      ),
  };
}
export async function prepareRestoreMaterialVersion(
  root: string,
  state: LibraryState,
  currentID: string,
  versionID: string,
  ops: FileOp[],
): Promise<{ materialID: string; message: string }> {
  assertID(versionID);
  const versions = materialVersions(state, currentID);
  if (
    versions.currentID !== currentID.toUpperCase() ||
    versionID.toUpperCase() === currentID.toUpperCase()
  )
    throw new Error('请选择当前资料和一个不同的历史版本');
  const current = state.materials.find((m) => m.id === currentID.toUpperCase())!,
    selected = state.materials.find(
      (m) => m.id === versionID.toUpperCase() && m.sourcePath === current.sourcePath,
    );
  if (!selected || !selected.isManaged) throw new Error('历史版本不存在或不是本地托管文件');
  const source = await materialFile(root, selected);
  if (!source) throw new Error('历史版本文件缺失，不能恢复');
  const course = state.courses.find((c) => c.id === current.courseID);
  if (current.courseID && (!course || course.isArchived || course.isMissing))
    throw new Error('课程已归档、移除或目录缺失');
  const connection = teachingConnections(state).find((c) =>
      c.items.some((i) => i.localID === current.id && i.id.startsWith('file:')),
    ),
    hash = await digestFile(source),
    currentFile = await materialFile(root, current),
    currentHash = currentFile ? await digestFile(currentFile) : undefined;
  const restored: Material = {
    ...current,
    id: uuid(),
    originalName: selected.originalName,
    size: (await fs.stat(source)).size,
    addedAt: swiftNow(),
    isManaged: true,
  };
  delete restored.isMissing;
  delete restored.lastOpenedAt;
  restored.storedPath = await immutableTarget(root, state, restored, ops);
  restored.teachingVersion = {
    role: 'current',
    digest: hash,
    restoredFrom: selected.id,
    previousID: current.id,
  } satisfies VersionMetadata;
  await archiveCurrent(root, state, current, connection, ops, currentFile, currentHash);
  ops.push({ kind: 'copy', from: source, to: restored.storedPath, sourceHash: hash });
  state.materials.push(restored);
  replaceActiveReferences(state, current.id, restored.id);
  if (connection) {
    const link = connection.items.find((i) => i.localID === current.id)!;
    link.localID = restored.id;
    saveConnection(state, connection);
  }
  for (const folder of state.materialFolders)
    if (!folder.isMissing) {
      folder.storageDirectory ??= folderDirectory(state, folder);
      await ensureDirectories(root, folder.storageDirectory, ops);
    }
  return { materialID: restored.id, message: '已恢复为新版本；此前当前版本和所选历史版本均已保留' };
}
