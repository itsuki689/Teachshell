import path from 'node:path';
import { assertID, type LibraryState } from '../../../../shared/model.ts';
import { component, exists, materialPath, safePath } from '../../filesystem/paths.ts';
import type { FileOp } from '../atomic.ts';

export async function planDirectories(root: string, paths: string[], ops: FileOp[]) {
  const planned = new Set(ops.map((o) => o.to));
  for (const rel of paths) {
    const parts = rel.split('/');
    for (let n = 2; n <= parts.length; n++) {
      const p = parts.slice(0, n).join('/');
      if (!planned.has(p) && !(await exists(await safePath(root, p)))) {
        ops.push({ kind: 'mkdir', to: p });
        planned.add(p);
      }
    }
  }
}
export function assertCourse(state: LibraryState, courseID?: string) {
  if (courseID) {
    assertID(courseID);
    if (!state.courses.some((c) => c.id === courseID)) throw new Error('课程不存在');
  }
}
export function assertFolder(state: LibraryState, folderID?: string, courseID?: string) {
  if (folderID) {
    assertID(folderID);
    if (!state.materialFolders.some((f) => f.id === folderID && f.courseID === courseID))
      throw new Error('文件夹不属于该课程');
  }
}
export function remapPaths(s: LibraryState, from: string, to: string) {
  const replace = (p: string) =>
    p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p;
  for (const c of s.courses)
    if (c.storageDirectory) c.storageDirectory = replace(c.storageDirectory);
  for (const f of s.materialFolders)
    if (f.storageDirectory) f.storageDirectory = replace(f.storageDirectory);
  for (const m of s.materials) {
    if (m.isManaged) m.storedPath = replace(m.storedPath);
    if (m.storageDirectory) m.storageDirectory = replace(m.storageDirectory);
  }
}
export async function relocateMaterials(
  root: string,
  s: LibraryState,
  ops: FileOp[],
  ids: string[],
  courseID?: string,
  folderID?: string,
) {
  assertCourse(s, courseID);
  assertFolder(s, folderID, courseID);
  for (const mid of ids) {
    const m = s.materials.find((m) => m.id === mid);
    if (!m) throw new Error('资料不存在');
    if (m.courseID === courseID && m.folderID === folderID) continue;
    const from = m.storedPath;
    m.courseID = courseID;
    m.folderID = folderID;
    delete m.storageDirectory;
    delete m.customOrder;
    if (m.isManaged && !m.isMissing) {
      let to = materialPath(s, m);
      if (to !== from) {
        if ((await exists(await safePath(root, to))) || ops.some((o) => o.to === to)) {
          m.storageName = m.id + '-' + component(m.originalName, 218);
          to = materialPath(s, m);
        }
        await planDirectories(root, [path.posix.dirname(to)], ops);
        ops.push({ kind: 'move', from, to });
        m.storedPath = to;
      }
    }
  }
}
