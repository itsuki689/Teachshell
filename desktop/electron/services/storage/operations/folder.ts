import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  decodeLibrary,
  requiredText,
  swiftNow,
  textValue,
  type MaterialFolder,
} from '../../../../shared/model.ts';
import { fileName, folderDirectory } from '../../filesystem/paths.ts';
import {
  assertCourse,
  assertFolder,
  planDirectories,
  relocateMaterials,
  remapPaths,
} from './placement.ts';
import type { OperationStore } from '../storage-engine.ts';

export function folderOperations(store: Pick<OperationStore, 'root' | 'mutate'>) {
  return {
    async createFolder(input: Partial<MaterialFolder>) {
      return store.mutate(async (s, ops) => {
        assertCourse(s, input.courseID);
        assertFolder(s, input.parentID, input.courseID);
        const f: MaterialFolder = {
          id: input.id ?? randomUUID().toUpperCase(),
          name: fileName(requiredText(input.name)),
          courseID: input.courseID,
          parentID: input.parentID,
          createdAt: swiftNow(),
        };
        if (input.colorHex !== undefined) f.colorHex = textValue(input.colorHex);
        if (
          s.materialFolders.some(
            (v) =>
              v.courseID === f.courseID &&
              v.parentID === f.parentID &&
              v.name.normalize('NFC').toLowerCase() === f.name.normalize('NFC').toLowerCase(),
          )
        )
          throw new Error('同层文件夹名称重复');
        s.materialFolders.push(f);
        await planDirectories(store.root, [folderDirectory(s, f)], ops);
      });
    },
    async updateFolder(folderID: string, patch: Partial<MaterialFolder>) {
      return store.mutate(async (s, ops) => {
        const f = s.materialFolders.find((f) => f.id === folderID);
        if (!f) throw new Error('文件夹不存在');
        if (f.isMissing) throw new Error('文件夹缺失');
        const from = folderDirectory(s, f),
          originalCourseID = f.courseID,
          originalParentID = f.parentID,
          originalName = f.name;
        const descendants = new Set([f.id]);
        let added = true;
        while (added) {
          added = false;
          for (const child of s.materialFolders)
            if (child.parentID && descendants.has(child.parentID) && !descendants.has(child.id)) {
              descendants.add(child.id);
              added = true;
            }
        }
        if (patch.name !== undefined) f.name = fileName(requiredText(patch.name));
        if ('colorHex' in patch) {
          if (patch.colorHex === undefined) delete f.colorHex;
          else f.colorHex = textValue(patch.colorHex);
        }
        if ('courseID' in patch) {
          f.courseID = patch.courseID;
          if (f.courseID !== originalCourseID && !('parentID' in patch)) delete f.parentID;
        }
        if ('parentID' in patch) f.parentID = patch.parentID;
        if (f.parentID && descendants.has(f.parentID)) throw new Error('不能移入自身子目录');
        assertCourse(s, f.courseID);
        assertFolder(s, f.parentID, f.courseID);
        for (const child of s.materialFolders)
          if (descendants.has(child.id)) child.courseID = f.courseID;
        for (const m of s.materials)
          if (m.folderID && descendants.has(m.folderID)) {
            if (m.courseID !== f.courseID) delete m.customOrder;
            m.courseID = f.courseID;
          }
        const moving = f.courseID !== originalCourseID || f.parentID !== originalParentID;
        if (moving) delete f.storageDirectory;
        else if (f.name !== originalName && f.storageDirectory)
          f.storageDirectory = path.posix.dirname(f.storageDirectory) + '/' + f.name;
        decodeLibrary(s);
        const to = folderDirectory(s, f);
        if (to.startsWith(from + '/')) throw new Error('不能移入自身子目录');
        if (to !== from) {
          await planDirectories(store.root, [path.posix.dirname(to)], ops);
          ops.push({ kind: 'move', from, to });
          remapPaths(s, from, to);
        }
      });
    },
    async dissolveFolder(folderID: string) {
      return store.mutate(async (s, ops) => {
        const f = s.materialFolders.find((f) => f.id === folderID);
        if (!f) throw new Error('文件夹不存在');
        const ids = new Set([folderID]);
        let n = 0;
        while (n !== ids.size) {
          n = ids.size;
          for (const child of s.materialFolders)
            if (child.parentID && ids.has(child.parentID)) ids.add(child.id);
        }
        await relocateMaterials(
          store.root,
          s,
          ops,
          s.materials.filter((m) => m.folderID && ids.has(m.folderID)).map((m) => m.id),
          f.courseID,
          f.parentID,
        );
        s.materialFolders = s.materialFolders.filter((f) => !ids.has(f.id));
      });
    },
  };
}
