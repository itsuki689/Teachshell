import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ImportResult } from '../../../../shared/api.ts';
import {
  assertID,
  requiredText,
  swiftNow,
  textValue,
  type Material,
} from '../../../../shared/model.ts';
import { compareMaterials } from '../../../../shared/ordering.ts';
import { fileName, materialPath, safeExternal } from '../../filesystem/paths.ts';
import * as teachingMaterials from '../../resource/versions.ts';
import { assertCourse, assertFolder, planDirectories, relocateMaterials } from './placement.ts';
import type { OperationStore } from '../storage-engine.ts';

export function materialOperations(
  store: Pick<OperationStore, 'root' | 'mutate' | 'withWorkspace' | 'revision' | 'rememberRemoved'>,
) {
  return {
    relinkMaterial(materialID: string, file: string) {
      assertID(materialID);
      return store.mutate(async (state) => {
        const material = state.materials.find((item) => item.id === materialID);
        if (!material || material.isManaged) throw new Error('只能重新关联外部引用资料');
        const resolved = await safeExternal(file);
        const stat = await fs.stat(resolved);
        if (!stat.isFile()) throw new Error('请选择文件');
        material.sourcePath = material.storedPath = resolved;
        material.originalName = path.basename(resolved);
        material.size = stat.size;
        delete material.isMissing;
      });
    },
    reorderMaterials(ids: string[], beforeID?: string) {
      ids.forEach(assertID);
      if (beforeID) assertID(beforeID);
      return store.mutate((state) => {
        const selected = new Set(ids);
        const first = state.materials.find((item) => selected.has(item.id));
        if (!first || selected.size !== ids.length) throw new Error('无效资料选择');
        const siblings = state.materials
          .filter((item) => item.courseID === first.courseID && item.folderID === first.folderID)
          .sort((a, b) => compareMaterials(a, b, 'custom'));
        if (
          ids.some((id) => !siblings.some((item) => item.id === id)) ||
          (beforeID && !siblings.some((item) => item.id === beforeID))
        )
          throw new Error('只能在同一文件夹内排序');
        if (beforeID && selected.has(beforeID)) return;
        const moving = siblings.filter((item) => selected.has(item.id));
        const remaining = siblings.filter((item) => !selected.has(item.id));
        remaining.splice(
          beforeID ? remaining.findIndex((item) => item.id === beforeID) : remaining.length,
          0,
          ...moving,
        );
        remaining.forEach((item, index) => {
          item.customOrder = index;
        });
        const course = state.courses.find((item) => item.id === first.courseID);
        if (course) course.materialSort = 'custom';
      });
    },
    async importFiles(
      paths: string[],
      input: { courseID?: string; folderID?: string; category?: string; copy?: boolean } = {},
    ): Promise<ImportResult> {
      const result: ImportResult = { imported: 0, skipped: 0, errors: [] };
      await store.mutate(async (s, ops) => {
        assertCourse(s, input.courseID);
        assertFolder(s, input.folderID, input.courseID);
        const candidates: string[] = [];
        const visit = async (p: string) => {
          try {
            const safe = await safeExternal(p);
            const st = await fs.lstat(safe);
            if (st.isDirectory()) {
              for (const item of await fs.readdir(safe))
                if (!item.startsWith('.')) await visit(path.join(safe, item));
            } else if (st.isFile()) candidates.push(safe);
            else throw new Error('只支持普通文件');
          } catch (e) {
            result.errors.push(`${path.basename(p)}：${String(e)}`);
          }
        };
        for (const p of paths) await visit(p);
        const seen = new Set(
          s.materials.filter((m) => m.courseID === input.courseID).map((m) => m.sourcePath),
        );
        for (const p of candidates) {
          if (seen.has(p)) {
            result.skipped++;
            continue;
          }
          const st = await fs.stat(p);
          const name = path.basename(p);
          const m: Material = {
            id: randomUUID().toUpperCase(),
            courseID: input.courseID,
            folderID: input.folderID,
            title: path.basename(name, path.extname(name)),
            originalName: name,
            sourcePath: p,
            storedPath: p,
            isManaged: input.copy !== false,
            category: requiredText(input.category ?? '课件', 100),
            tags: '',
            notes: '',
            isFavorite: false,
            size: st.size,
            addedAt: swiftNow(),
          };
          if (m.isManaged) {
            m.storedPath = materialPath(s, m);
            await planDirectories(store.root, [path.posix.dirname(m.storedPath)], ops);
            ops.push({ kind: 'copy', from: p, to: m.storedPath });
          }
          s.materials.push(m);
          seen.add(p);
          result.imported++;
        }
      });
      return result;
    },
    async updateMaterial(materialID: string, patch: Partial<Material> & { filename?: string }) {
      return store.mutate(async (s, ops) => {
        const m = s.materials.find((m) => m.id === materialID);
        if (!m) throw new Error('资料不存在');
        for (const k of ['title', 'category', 'tags', 'notes'] as const)
          if (patch[k] !== undefined)
            m[k] =
              k === 'title' || k === 'category'
                ? requiredText(patch[k])
                : textValue(patch[k], 100000);
        if (patch.isFavorite !== undefined) {
          if (typeof patch.isFavorite !== 'boolean') throw new Error('无效收藏状态');
          m.isFavorite = patch.isFavorite;
        }
        if (patch.filename !== undefined) {
          if (!m.isManaged) throw new Error('外部引用不能重命名原文件');
          if (m.isMissing) throw new Error('文件缺失');
          const name = fileName(patch.filename);
          if (path.extname(name).toLowerCase() !== path.extname(m.originalName).toLowerCase())
            throw new Error('重命名必须保留扩展名');
          const from = m.storedPath;
          const to = path.posix.dirname(from) + '/' + name;
          if (to !== from) {
            ops.push({ kind: 'move', from, to });
            m.storedPath = to;
            m.storageName = name;
            m.originalName = name;
          }
        }
        if (patch.lastOpenedAt !== undefined) m.lastOpenedAt = patch.lastOpenedAt;
      });
    },
    async moveMaterials(ids: string[], courseID?: string, folderID?: string) {
      return store.mutate((s, ops) =>
        relocateMaterials(store.root, s, ops, ids, courseID, folderID),
      );
    },
    async removeMaterials(ids: string[]) {
      return store.mutate(async (s) => {
        await store.rememberRemoved(s.materials.filter((m) => ids.includes(m.id)).map((m) => m.id));
        s.materials = s.materials.filter((m) => !ids.includes(m.id));
        for (const t of s.tasks) {
          t.materialIDs = t.materialIDs.filter((mid) => !ids.includes(mid));
          for (const e of t.exceptions ?? []) {
            const d = e.details as Record<string, unknown> | undefined;
            if (Array.isArray(d?.materialIDs))
              d.materialIDs = d.materialIDs.filter((mid) => !ids.includes(String(mid)));
          }
        }
      });
    },
    listMaterialVersions(materialID: string) {
      return store.withWorkspace((state) =>
        Promise.resolve({
          ...teachingMaterials.materialVersions(state, materialID),
          revision: store.revision(),
        }),
      );
    },
    async restoreMaterialVersion(currentID: string, versionID: string, expectedRevision?: string) {
      let result!: { materialID: string; message: string };
      const snapshot = await store.mutate(async (state, ops) => {
        if (expectedRevision !== undefined && store.revision() !== expectedRevision)
          throw new Error('资料库已变化，请重新读取版本列表');
        result = await teachingMaterials.prepareRestoreMaterialVersion(
          store.root,
          state,
          currentID,
          versionID,
          ops,
        );
      });
      return { snapshot, ...result };
    },
  };
}
