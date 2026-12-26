import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { reorderCourses } from '../../../../shared/course-order.ts';
import { assertID, requiredText, textValue, type Course } from '../../../../shared/model.ts';
import {
  component,
  courseDirectory,
  exists,
  materialRoot,
  safePath,
} from '../../filesystem/paths.ts';
import { validateHomeworkMount } from '../../resource/homework.ts';
import { planDirectories, relocateMaterials, remapPaths } from './placement.ts';
import type { OperationStore } from '../storage-engine.ts';

export function courseOperations(store: Pick<OperationStore, 'root' | 'mutate'>) {
  return {
    async createCourse(input: Partial<Course>) {
      return store.mutate(async (s, ops) => {
        const c: Course = {
          id: input.id ?? randomUUID().toUpperCase(),
          name: requiredText(input.name),
          semester: textValue(input.semester ?? ''),
          teacher: textValue(input.teacher ?? ''),
          colorHex: input.colorHex ?? '#39786B',
          isArchived: input.isArchived ?? false,
          // Persist the directory name that synchronize() will observe so a new
          // course does not immediately invalidate the mutation guard we return.
          materialRootName: '资料',
        };
        assertID(c.id);
        if (typeof c.isArchived !== 'boolean') throw new Error('无效归档状态');
        s.courses.push(c);
        await planDirectories(
          store.root,
          [materialRoot(s, c.id), courseDirectory(c) + '/作业'],
          ops,
        );
      });
    },
    async updateCourse(courseID: string, patch: Partial<Course>) {
      assertID(courseID);
      return store.mutate(async (s, ops) => {
        const c = s.courses.find((c) => c.id === courseID);
        if (!c) throw new Error('课程不存在');
        const old = courseDirectory(c);
        if (patch.name !== undefined) c.name = requiredText(patch.name);
        for (const k of ['semester', 'teacher', 'colorHex'] as const)
          if (patch[k] !== undefined) c[k] = textValue(patch[k]);
        if (patch.isArchived !== undefined) {
          if (typeof patch.isArchived !== 'boolean') throw new Error('无效归档状态');
          c.isArchived = patch.isArchived;
        }
        if (patch.materialSort !== undefined) {
          if (!['name', 'time', 'custom'].includes(patch.materialSort))
            throw new Error('无效排序方式');
          c.materialSort = patch.materialSort;
        }
        if (patch.name !== undefined) {
          const target = path.posix.dirname(old) + '/' + component(c.name) + ` [${c.id}]`;
          if (target !== old) {
            if (c.isMissing) throw new Error('课程目录缺失，请先恢复文件');
            c.storageDirectory = target;
            if (await exists(await safePath(store.root, old)))
              ops.push({ kind: 'move', from: old, to: target });
            remapPaths(s, old, target);
          }
        }
        for (const task of s.tasks)
          if (!task.archivedAt) {
            if (task.courseID === c.id) task.courseNameSnapshot = c.name;
            for (const e of task.exceptions ?? []) {
              const d = e.details as Record<string, unknown> | undefined;
              if (d?.courseID === c.id) d.courseNameSnapshot = c.name;
            }
          }
      });
    },
    reorderCourse(courseID: string, beforeID: string | undefined, visibleIDs: string[]) {
      assertID(courseID);
      if (beforeID) assertID(beforeID);
      return store.mutate((state) => reorderCourses(state, courseID, beforeID, visibleIDs));
    },
    async deleteCourse(courseID: string) {
      return store.mutate(async (s, ops) => {
        const c = s.courses.find((c) => c.id === courseID);
        if (!c) throw new Error('课程不存在');
        await relocateMaterials(
          store.root,
          s,
          ops,
          s.materials.filter((m) => m.courseID === courseID).map((m) => m.id),
        );
        s.courses = s.courses.filter((c) => c.id !== courseID);
        s.materialFolders = s.materialFolders.filter((f) => f.courseID !== courseID);
        s.teachingConnections = s.teachingConnections.filter((c) => c.courseID !== courseID);
        for (const t of s.tasks) {
          if (t.courseID === courseID) {
            delete t.courseID;
            if (!t.archivedAt || t.courseNameSnapshot == null) t.courseNameSnapshot = c.name;
          }
          for (const e of t.exceptions ?? []) {
            const d = e.details as Record<string, unknown> | undefined;
            if (d?.courseID === courseID) {
              delete d.courseID;
              if (!t.archivedAt || d.courseNameSnapshot == null) d.courseNameSnapshot = c.name;
            }
          }
        }
        const unlink = (value: unknown) => {
          if (!value || typeof value !== 'object') return;
          for (const [key, v] of Object.entries(value)) {
            if (key === 'courseID' && v === courseID)
              delete (value as Record<string, unknown>)[key];
            else unlink(v);
          }
        };
        for (const term of s.timetableTerms) unlink(term);
      });
    },
    setHomeworkFolder(courseID: string, candidate?: string) {
      return store.mutate(async (state) => {
        assertID(courseID);
        const c = state.courses.find((c) => c.id.toUpperCase() === courseID.toUpperCase());
        if (!c) throw new Error('课程不存在');
        if (candidate === undefined) delete c.homeworkFolder;
        else c.homeworkFolder = await validateHomeworkMount(store.root, state, c.id, candidate);
      });
    },
  };
}
