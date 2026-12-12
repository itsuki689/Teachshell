import { scanLibraryFiles, type Entry, type Observation } from '../filesystem/library-scan.ts';
import { collectObservations, reconcileIndex } from './file-index.ts';
import { quickPlanValues } from '../../../shared/schedule-quick-add.ts';
import type { QuickPlanInput } from '../../../shared/schedule-quick-add.ts';
import { validateAppearancePatch } from '../../../shared/appearance.ts';
import type { AppearancePatch } from '../../../shared/appearance.ts';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import lockfile from 'proper-lockfile';
import {
  decodeLibrary,
  emptyLibrary,
  swiftNow,
  assertID,
  requiredText,
  textValue,
  dateMs,
} from '../../../shared/model.ts';
import type {
  Course,
  Material,
  MaterialFolder,
  StudyTask,
  LibraryState,
  SwiftDate,
} from '../../../shared/model.ts';
import type { Snapshot, ImportResult } from '../../../shared/api.ts';
import {
  component,
  courseDirectory,
  materialRoot,
  folderDirectory,
  materialDirectory,
  materialPath,
  safePath,
  safeExternal,
  exists,
  fileName,
} from '../filesystem/paths.ts';
import {
  atomicWrite,
  commitTransaction,
  recoverTransaction,
  digest,
  digestFile,
} from './atomic.ts';
import type { FileOp } from './atomic.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';
import { recoverBackupRestore, restoreBackupTransaction } from './backup-restore.ts';
import {
  assertNotPendingBackup,
  inspectRestoreSource,
  prepareUpgradeRestore,
  type RestoreSource,
} from './upgrade-backup.ts';
import { prepareLegacyHomework } from './legacy-homework.ts';
import * as teachingMaterials from '../resource/versions.ts';
import {
  importUndergraduateTimetable,
  updateTimetableSettings,
  cancelTimetableOccurrence,
  restoreTimetableOccurrence,
  rescheduleTimetableOccurrence,
  restoreTimetableReschedule,
  setTimetableMonthVisible,
  updateTimetableMeeting,
  setTimetableMeetingColor,
  deleteTimetableMeeting,
  validateTimetables,
} from '../course/timetable.ts';
import type {
  TimetableImportSummary,
  TimetableSettingsInput,
  TimetableRescheduleInput,
  TimetableMeetingInput,
} from '../../../shared/timetable.ts';
import {
  saveAdvancedPlan,
  changePlanStatus,
  removeAdvancedPlan,
  validatePlans,
  setPlanOccurrenceTime,
} from '../course/plans.ts';
import type { PlanEditScope, PlanStatus } from '../../../shared/plans.ts';
import { validateHomeworkMount } from '../resource/homework.ts';
import { readToolbarActions } from '../../../shared/toolbar.ts';
import { reorderCourses } from '../../../shared/course-order.ts';
import { compareMaterials } from '../../../shared/ordering.ts';
import { readReminderSettings } from '../../../shared/reminders.ts';
const id = () => randomUUID().toUpperCase();
const marker = '.teachshelf-electron.json';
interface PlanChange {
  before: StudyTask[];
  after: StudyTask[];
}
const planFingerprint = (value: unknown): string | undefined =>
  JSON.stringify(value, (key, v) =>
    key === 'overriddenFields' && Array.isArray(v)
      ? [...v].sort()
      : v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v,
  );
function planChangeMatches(tasks: StudyTask[], change: PlanChange) {
  const ids = new Set([...change.before, ...change.after].map((p) => p.id.toUpperCase()));
  return [...ids].every(
    (id) =>
      planFingerprint(tasks.find((p) => p.id.toUpperCase() === id)) ===
      planFingerprint(change.after.find((p) => p.id.toUpperCase() === id)),
  );
}
let snapshotSequence = 0;
export class Repository {
  readonly root: string;
  private workspaceIdentity = randomUUID();
  get workspaceID() {
    return this.workspaceIdentity;
  }
  // The public revision hashes the canonical model. The on-disk digest also
  // detects changes in the interval between validation and starting a transaction.
  private stateValue!: LibraryState;
  private stateRevision!: string;
  private indexDigest!: string;
  private publish(state: LibraryState, indexDigest: string) {
    this.stateValue = state;
    this.stateRevision = digest(JSON.stringify(state));
    this.indexDigest = indexDigest;
  }
  private async loadIndex() {
    const bytes = await fs.readFile(await safePath(this.root, 'library.json', true));
    this.publish(decodeLibrary(JSON.parse(bytes.toString('utf8'))), digest(bytes));
  }
  get revision() {
    return this.stateRevision;
  }
  get appearance() {
    return this.stateValue.appearance;
  }
  materialOriginalName(id: string) {
    return this.stateValue.materials.find((m) => m.id === id)?.originalName;
  }
  get reminderState(): LibraryState {
    const { courses, tasks, timetableTerms, accentColor, reminders } = this.stateValue;
    return {
      ...emptyLibrary(),
      ...structuredClone({ courses, tasks, timetableTerms, accentColor, reminders }),
    };
  }
  private planUndo?: PlanChange;
  private canUndoPlan() {
    return !!this.planUndo && planChangeMatches(this.stateValue.tasks, this.planUndo);
  }
  private timetableUndo?: { before: LibraryState['timetableTerms']; after: string };
  private canUndoTimetable() {
    return (
      !!this.timetableUndo &&
      this.timetableUndo.after === JSON.stringify(this.stateValue.timetableTerms)
    );
  }
  private release?: () => Promise<void>;
  private closing?: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private observations: Record<string, Observation> = {};
  private removed = new Set<string>();
  warnings: string[] = [];
  private requestWorkspace = new AsyncLocalStorage<string>();
  withRequestWorkspace<T>(action: () => Promise<T>): Promise<T> {
    return this.requestWorkspace.run(this.workspaceID, action);
  }
  private mutationGuard = new AsyncLocalStorage<{ check: () => void; requireFiles: boolean }>();
  withRevisionGuard<T>(guard: () => void, action: () => Promise<T>): Promise<T> {
    return this.mutationGuard.run({ check: guard, requireFiles: false }, action);
  }
  withMutationGuard<T>(guard: (state: LibraryState) => void, action: () => Promise<T>): Promise<T> {
    return this.mutationGuard.run({ check: () => guard(this.state), requireFiles: true }, action);
  }
  withWorkspace<T>(action: (state: LibraryState) => Promise<T>): Promise<T> {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      return action(this.state);
    });
  }
  restorePlanChanges(before: StudyTask[], after: StudyTask[]) {
    return this.mutate((state) => {
      for (const items of [before, after]) {
        const seen = new Set<string>();
        for (const plan of items) {
          assertID(plan.id);
          if (seen.has(plan.id.toUpperCase())) throw new Error('撤销记录包含重复计划');
          seen.add(plan.id.toUpperCase());
        }
      }
      const ids = new Set([...before, ...after].map((p) => p.id.toUpperCase()));
      if (!planChangeMatches(state.tasks, { before, after }))
        throw new Error('这些计划后来已被修改，无法撤销');
      state.tasks = state.tasks.filter((p) => !ids.has(p.id.toUpperCase()));
      state.tasks.push(...structuredClone(before));
      validatePlans(state);
    });
  }
  saveAppearance(input: AppearancePatch, expected?: string) {
    const patch = validateAppearancePatch(input);
    return this.mutateMetadata((state) => {
      if (expected !== undefined && this.revision !== expected)
        throw new Error('资料库已变化，请重新调整外观');
      const transition = patch.appearanceTransition;
      const previous = state.appearanceTransition as Record<string, unknown> | undefined;
      Object.assign(state, patch);
      if (transition) state.appearanceTransition = { ...previous, ...transition };
    });
  }
  saveReminders(input: unknown) {
    const value = readReminderSettings(input);
    return this.mutateMetadata((state) => {
      state.reminders = value;
    });
  }
  saveQuickPlanCreation(enabled: boolean) {
    if (typeof enabled !== 'boolean') throw new Error('无效快捷添加设置');
    return this.mutateMetadata((state) => {
      state.allowQuickPlans = enabled;
    });
  }
  createQuickPlan(input: QuickPlanInput) {
    const values = quickPlanValues(input);
    return this.changePlans((state) => {
      if (state.allowQuickPlans === false) throw new Error('快捷添加已关闭');
      saveAdvancedPlan(state, values);
    });
  }
  saveToolbarSettings(actions: string[], expected?: string) {
    return this.mutateMetadata((state) => {
      if (expected !== undefined && this.revision !== expected)
        throw new Error('资料库已变化，请重新调整顶栏');
      state.toolbarSettings = {
        ...(state.toolbarSettings as Record<string, unknown> | undefined),
        actions: readToolbarActions({ actions }),
      };
    });
  }
  listMaterialVersions(materialID: string) {
    return this.withWorkspace((state) =>
      Promise.resolve({
        ...teachingMaterials.materialVersions(state, materialID),
        revision: this.revision,
      }),
    );
  }
  async restoreMaterialVersion(currentID: string, versionID: string, expectedRevision?: string) {
    let result!: { materialID: string; message: string };
    const snapshot = await this.mutate(async (state, ops) => {
      if (expectedRevision !== undefined && this.revision !== expectedRevision)
        throw new Error('资料库已变化，请重新读取版本列表');
      result = await teachingMaterials.prepareRestoreMaterialVersion(
        this.root,
        state,
        currentID,
        versionID,
        ops,
      );
    });
    return { snapshot, ...result };
  }
  setHomeworkFolder(courseID: string, candidate?: string) {
    return this.mutate(async (state) => {
      assertID(courseID);
      const c = state.courses.find((c) => c.id.toUpperCase() === courseID.toUpperCase());
      if (!c) throw new Error('课程不存在');
      if (candidate === undefined) delete c.homeworkFolder;
      else c.homeworkFolder = await validateHomeworkMount(this.root, state, c.id, candidate);
    });
  }
  onChanged?: (s: Snapshot) => void;
  private constructor(root: string) {
    this.root = root;
  }
  static async open(
    input: string,
    {
      create = false,
      initial,
      beforeLoad,
    }: {
      create?: boolean;
      initial?: LibraryState;
      beforeLoad?: (root: string, existing: boolean) => Promise<void>;
    } = {},
  ): Promise<Repository> {
    await fs.mkdir(input, { recursive: true });
    const root = await fs.realpath(input);
    await assertNotPendingBackup(root);
    await assertNativeLibrarySettled(root);
    const repo = new Repository(root);
    const index = await safePath(root, 'library.json', true);
    const existing = await exists(index);
    const mark = await safePath(root, marker, true);
    if ((await exists(index)) && !(await exists(mark)))
      throw new Error('这是原生资料库。请使用“复制导入资料库”，原库将保持不变。');
    if (!(await exists(index)) && !create) throw new Error('找不到资料库索引');
    repo.release = await lockfile.lock(root, {
      realpath: false,
      lockfilePath: path.join(root, '.desktop-writer.lock'),
      stale: 15000,
      retries: 0,
      onCompromised: (error) => {
        repo.warnings.push(error.message);
        repo.release = undefined;
      },
    });
    try {
      await assertNativeLibrarySettled(root);
      if (!(await exists(index))) {
        if (await exists(await safePath(root, 'library.json.bak', true)))
          throw new Error('主索引丢失但存在备份，拒绝创建空资料库');
        await atomicWrite(
          root,
          'library.json',
          JSON.stringify(initial ?? emptyLibrary(), null, 2) + '\n',
        );
        await atomicWrite(root, marker, JSON.stringify({ version: 1 }));
      }
      await recoverBackupRestore(root);
      await recoverTransaction(root);
      await repo.loadIndex();
      await beforeLoad?.(root, existing);
      await fs.mkdir(await safePath(root, 'files', true), { recursive: true });
      const obs = await safePath(root, '.desktop-observations.json', true);
      if (await exists(obs)) repo.observations = JSON.parse(await fs.readFile(obs, 'utf8'));
      const removed = await safePath(root, '.desktop-removed.json', true);
      if (await exists(removed))
        repo.removed = new Set(JSON.parse(await fs.readFile(removed, 'utf8')));
      const next = repo.state;
      const ops: FileOp[] = [];
      const upgrading = next.schemaVersion < 9;
      if (upgrading) {
        const directories = next.courses.flatMap((c) => [
          materialRoot(next, c.id),
          courseDirectory(c) + '/作业',
        ]);
        directories.push(
          ...next.materialFolders.filter((f) => !f.isMissing).map((f) => folderDirectory(next, f)),
        );
        await repo.directories(directories, ops);
        for (const m of next.materials)
          if (m.isManaged && !m.isMissing) {
            const from = m.storedPath;
            const to = materialPath(next, m);
            if (from !== to) {
              await repo.directories([path.posix.dirname(to)], ops);
              ops.push({ kind: 'move', from, to });
              m.storedPath = to;
            }
          }
        next.schemaVersion = 9;
      }
      const homework = await prepareLegacyHomework(root, next, ops);
      if (homework.sourceRoots.length)
        next.desktopLegacyHomeworkMigration = { version: 1, sourceRoots: homework.sourceRoots };
      if (upgrading || homework.sourceRoots.length) {
        const hash = await commitTransaction(
          root,
          next,
          ops,
          undefined,
          undefined,
          repo.indexDigest,
        );
        repo.publish(next, hash);
      }
      if (upgrading)
        repo.warnings.push('已在副本中升级旧版课件目录到 schema 9；原资料库保留不变。');
      if (homework.sourceRoots.length)
        repo.warnings.push(
          `已迁移旧作业 ${homework.copied} 个文件、合并 ${homework.deduplicated} 个相同文件；旧目录原件保留，冲突内容另存。`,
        );
      await repo.synchronize();
      return repo;
    } catch (e) {
      await repo.close();
      throw e;
    }
  }
  close(): Promise<void> {
    // Stop accepting work immediately, then drain everything already queued.
    // Concurrent callers share the same release rather than releasing twice.
    this.closing ??= (async () => {
      await this.queue;
      if (this.release) {
        await this.release();
        this.release = undefined;
      }
    })();
    return this.closing;
  }
  get state() {
    return structuredClone(this.stateValue);
  }
  snapshot(): Snapshot {
    return {
      root: this.root,
      workspaceID: this.workspaceID,
      sequence: ++snapshotSequence,
      state: this.state,
      revision: this.revision,
      warnings: [...this.warnings],
      canUndoTimetable: this.canUndoTimetable(),
      canUndoPlan: this.canUndoPlan(),
    };
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('资料库正在关闭或已关闭'));
    const workspace = this.requestWorkspace.getStore() ?? this.workspaceID;
    const p = this.queue.then(async () => {
      if (!this.release) throw new Error('资料库已关闭或写入锁失效');
      if (workspace !== this.workspaceID) throw new Error('资料库已还原，请重新操作');
      await this.assertRestoreSettled();
      return action();
    });
    this.queue = p.catch(() => {});
    return p;
  }
  private async directories(paths: string[], ops: FileOp[]) {
    const planned = new Set(ops.map((o) => o.to));
    for (const rel of paths) {
      const parts = rel.split('/');
      for (let n = 2; n <= parts.length; n++) {
        const p = parts.slice(0, n).join('/');
        if (!planned.has(p) && !(await exists(await safePath(this.root, p)))) {
          ops.push({ kind: 'mkdir', to: p });
          planned.add(p);
        }
      }
    }
  }
  private async verifyIndex() {
    const bytes = await fs.readFile(await safePath(this.root, 'library.json', true));
    const hash = digest(bytes);
    if (hash === this.indexDigest) return;
    // Accept formatting-only changes and legacy normalization, never an external edit.
    const current = decodeLibrary(JSON.parse(bytes.toString('utf8')));
    if (digest(JSON.stringify(current)) !== this.revision)
      throw new Error('索引被另一程序修改，请重新打开资料库，防止覆盖');
    this.indexDigest = hash;
  }
  // A title or preference edit does not resolve files. Leave observations intact
  // for the watcher/next sync, including identities of files moved during this edit.
  private async prepareMetadataChange(requireFiles = false) {
    const guard = this.mutationGuard.getStore();
    await this.synchronize(requireFiles || guard?.requireFiles === true);
    guard?.check();
    return this.state;
  }
  private mutateMetadata(change: (state: LibraryState) => void) {
    return this.serial(async () => {
      const next = await this.prepareMetadataChange();
      change(next);
      return this.write(next);
    });
  }
  private async write(next: LibraryState, ops?: FileOp[], didCommit?: () => void) {
    const validated = decodeLibrary(next);
    const hash = await commitTransaction(
      this.root,
      validated,
      ops ?? [],
      undefined,
      this.mutationGuard.getStore()?.check,
      this.indexDigest,
    );
    this.publish(validated, hash);
    // Publish session metadata in the same turn as the committed state. Read-only
    // snapshots may arrive while a write is waiting for filesystem operations.
    didCommit?.();
    if (ops) await this.refreshObservations();
    this.onChanged?.(this.snapshot());
    return this.snapshot();
  }
  private course(state: LibraryState, courseID?: string) {
    if (courseID) {
      assertID(courseID);
      if (!state.courses.some((c) => c.id === courseID)) throw new Error('课程不存在');
    }
  }
  private folder(state: LibraryState, folderID?: string, courseID?: string) {
    if (folderID) {
      assertID(folderID);
      if (!state.materialFolders.some((f) => f.id === folderID && f.courseID === courseID))
        throw new Error('文件夹不属于该课程');
    }
  }
  private async mutate(change: (next: LibraryState, ops: FileOp[]) => Promise<void> | void) {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      const next = this.state;
      const ops: FileOp[] = [];
      await change(next, ops);
      return this.write(next, ops);
    });
  }
  async createCourse(input: Partial<Course>) {
    return this.mutate(async (s, ops) => {
      const c: Course = {
        id: input.id ?? id(),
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
      await this.directories([materialRoot(s, c.id), courseDirectory(c) + '/作业'], ops);
    });
  }
  async updateCourse(courseID: string, patch: Partial<Course>) {
    assertID(courseID);
    return this.mutate(async (s, ops) => {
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
          if (await exists(await safePath(this.root, old)))
            ops.push({ kind: 'move', from: old, to: target });
          this.remap(s, old, target);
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
  }
  reorderCourse(courseID: string, beforeID: string | undefined, visibleIDs: string[]) {
    assertID(courseID);
    if (beforeID) assertID(beforeID);
    return this.mutate((state) => reorderCourses(state, courseID, beforeID, visibleIDs));
  }
  relinkMaterial(materialID: string, file: string) {
    assertID(materialID);
    return this.mutate(async (state) => {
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
  }
  reorderMaterials(ids: string[], beforeID?: string) {
    ids.forEach(assertID);
    if (beforeID) assertID(beforeID);
    return this.mutate((state) => {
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
  }
  private remap(s: LibraryState, from: string, to: string) {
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
  async deleteCourse(courseID: string) {
    return this.mutate(async (s, ops) => {
      const c = s.courses.find((c) => c.id === courseID);
      if (!c) throw new Error('课程不存在');
      await this.relocate(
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
          if (key === 'courseID' && v === courseID) delete (value as Record<string, unknown>)[key];
          else unlink(v);
        }
      };
      for (const term of s.timetableTerms) unlink(term);
    });
  }
  async importFiles(
    paths: string[],
    input: { courseID?: string; folderID?: string; category?: string; copy?: boolean } = {},
  ): Promise<ImportResult> {
    const result: ImportResult = { imported: 0, skipped: 0, errors: [] };
    await this.mutate(async (s, ops) => {
      this.course(s, input.courseID);
      this.folder(s, input.folderID, input.courseID);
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
          id: id(),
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
          await this.directories([path.posix.dirname(m.storedPath)], ops);
          ops.push({ kind: 'copy', from: p, to: m.storedPath });
        }
        s.materials.push(m);
        seen.add(p);
        result.imported++;
      }
    });
    return result;
  }
  async updateMaterial(materialID: string, patch: Partial<Material> & { filename?: string }) {
    return this.mutate(async (s, ops) => {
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
  }
  private async relocate(
    s: LibraryState,
    ops: FileOp[],
    ids: string[],
    courseID?: string,
    folderID?: string,
  ) {
    this.course(s, courseID);
    this.folder(s, folderID, courseID);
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
          if ((await exists(await safePath(this.root, to))) || ops.some((o) => o.to === to)) {
            m.storageName = m.id + '-' + component(m.originalName, 218);
            to = materialPath(s, m);
          }
          await this.directories([path.posix.dirname(to)], ops);
          ops.push({ kind: 'move', from, to });
          m.storedPath = to;
        }
      }
    }
  }
  async moveMaterials(ids: string[], courseID?: string, folderID?: string) {
    return this.mutate((s, ops) => this.relocate(s, ops, ids, courseID, folderID));
  }
  async removeMaterials(ids: string[]) {
    return this.mutate(async (s) => {
      for (const m of s.materials.filter((m) => ids.includes(m.id))) {
        const ob = this.observations['file:' + m.id];
        if (ob) this.removed.add(ob.identity);
      }
      await atomicWrite(this.root, '.desktop-removed.json', JSON.stringify([...this.removed]));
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
  }
  async createFolder(input: Partial<MaterialFolder>) {
    return this.mutate(async (s, ops) => {
      this.course(s, input.courseID);
      this.folder(s, input.parentID, input.courseID);
      const f: MaterialFolder = {
        id: input.id ?? id(),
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
      await this.directories([folderDirectory(s, f)], ops);
    });
  }
  async updateFolder(folderID: string, patch: Partial<MaterialFolder>) {
    return this.mutate(async (s, ops) => {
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
      this.course(s, f.courseID);
      this.folder(s, f.parentID, f.courseID);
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
        await this.directories([path.posix.dirname(to)], ops);
        ops.push({ kind: 'move', from, to });
        this.remap(s, from, to);
      }
    });
  }
  async dissolveFolder(folderID: string) {
    return this.mutate(async (s, ops) => {
      const f = s.materialFolders.find((f) => f.id === folderID);
      if (!f) throw new Error('文件夹不存在');
      const ids = new Set([folderID]);
      let n = 0;
      while (n !== ids.size) {
        n = ids.size;
        for (const child of s.materialFolders)
          if (child.parentID && ids.has(child.parentID)) ids.add(child.id);
      }
      await this.relocate(
        s,
        ops,
        s.materials.filter((m) => m.folderID && ids.has(m.folderID)).map((m) => m.id),
        f.courseID,
        f.parentID,
      );
      s.materialFolders = s.materialFolders.filter((f) => !ids.has(f.id));
    });
  }
  async importTimetable(
    schedule: unknown,
  ): Promise<{ snapshot: Snapshot; summary: TimetableImportSummary }> {
    let summary!: TimetableImportSummary;
    const snapshot = await this.changeTimetable(async (s, ops) => {
      const previous = new Set(s.courses.map((c) => c.id));
      summary = importUndergraduateTimetable(s, schedule);
      await this.directories(
        s.courses
          .filter((c) => !previous.has(c.id))
          .flatMap((c) => [materialRoot(s, c.id), courseDirectory(c) + '/作业']),
        ops,
      );
    });
    return { snapshot, summary };
  }
  async saveTimetableSettings(termID: string, input: TimetableSettingsInput) {
    return this.changeTimetable((s) => updateTimetableSettings(s, termID, input));
  }
  async deleteTimetableTerm(termID: string) {
    return this.changeTimetable((s) => {
      if (!s.timetableTerms.some((term) => term.id === termID)) throw new Error('学期课表不存在');
      // Course folders, materials and independent plans outlive their timetable.
      s.timetableTerms = s.timetableTerms.filter((term) => term.id !== termID);
    });
  }
  private async changeTimetable(
    change: (state: LibraryState, ops: FileOp[]) => boolean | void | Promise<boolean | void>,
  ) {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      const next = this.state;
      const before = structuredClone(next.timetableTerms);
      const ops: FileOp[] = [];
      if ((await change(next, ops)) === false) return this.snapshot();
      const after = JSON.stringify(next.timetableTerms);
      if (after === JSON.stringify(before)) {
        // Course creation is independent of the undoable timetable projection.
        if (next.courses.length !== this.stateValue.courses.length || ops.length)
          return this.write(next, ops);
        return this.snapshot();
      }
      return this.write(next, ops, () => {
        this.timetableUndo = { before, after };
      });
    });
  }
  async cancelTimetableClass(termID: string, meetingID: string, date: SwiftDate, reason = '') {
    return this.changeTimetable((s) =>
      cancelTimetableOccurrence(s, termID, meetingID, date, reason),
    );
  }
  async restoreTimetableClass(termID: string, cancellationID: string) {
    return this.changeTimetable((s) => restoreTimetableOccurrence(s, termID, cancellationID));
  }
  async rescheduleTimetableClass(
    termID: string,
    meetingID: string,
    date: SwiftDate,
    input: TimetableRescheduleInput,
  ) {
    return this.changeTimetable((s) =>
      rescheduleTimetableOccurrence(s, termID, meetingID, date, input),
    );
  }
  async restoreTimetableMove(termID: string, rescheduleID: string) {
    return this.changeTimetable((s) => restoreTimetableReschedule(s, termID, rescheduleID));
  }
  async setTimetableMeetingMonthVisible(termID: string, meetingID: string, visible: boolean) {
    return this.changeTimetable((s) => setTimetableMonthVisible(s, termID, meetingID, visible));
  }
  async updateTimetableMeeting(termID: string, meetingID: string, input: TimetableMeetingInput) {
    return this.changeTimetable((s) => updateTimetableMeeting(s, termID, meetingID, input));
  }
  async setTimetableMeetingColor(termID: string, meetingID: string, hex: string | null) {
    return this.changeTimetable((s) => setTimetableMeetingColor(s, termID, meetingID, hex));
  }
  async deleteTimetableMeeting(termID: string, meetingID: string) {
    return this.changeTimetable((s) => deleteTimetableMeeting(s, termID, meetingID));
  }
  async undoTimetableChange() {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      if (!this.canUndoTimetable()) throw new Error('课表后来已变化，无法撤销');
      // Courses created by an import may already have files or plans attached.
      // Restore only the prior timetable, including exceptions and settings.
      const next = this.state;
      next.timetableTerms = structuredClone(this.timetableUndo!.before);
      validateTimetables(next);
      return this.write(next, undefined, () => {
        this.timetableUndo = undefined;
      });
    });
  }
  async savePlan(
    input: Partial<StudyTask>,
    scope: PlanEditScope = 'all',
    originalDate?: SwiftDate,
  ) {
    return this.changePlans(
      (s) => saveAdvancedPlan(s, input, scope, originalDate),
      input.archivedAt != null,
    );
  }
  async setPlanOccurrenceTime(
    id: string,
    originalDate: SwiftDate,
    day: SwiftDate,
    range: { start: number; end: number },
  ) {
    return this.changePlans((state) => setPlanOccurrenceTime(state, id, originalDate, day, range));
  }
  async setPlanStatus(
    planID: string,
    status: PlanStatus,
    scope: PlanEditScope = 'all',
    originalDate?: SwiftDate,
  ) {
    return this.changePlans(
      (s) => changePlanStatus(s, planID, status, scope, originalDate),
      status === 'archive' || status === 'unarchive',
    );
  }
  async deletePlan(planID: string, scope: PlanEditScope = 'all', originalDate?: SwiftDate) {
    return this.changePlans((s) => removeAdvancedPlan(s, planID, scope, originalDate));
  }
  /** Keep only the latest actual plan edit, including every ID in a future-series split. */
  private changePlans(change: (state: LibraryState) => unknown, requireFiles = false) {
    return this.serial(async () => {
      const next = await this.prepareMetadataChange(requireFiles);
      const before = this.stateValue.tasks;
      change(next);
      const oldPlans = new Map(before.map((t) => [t.id, t]));
      const newPlans = new Map(next.tasks.map((t) => [t.id, t]));
      const ids = new Set([...oldPlans.keys(), ...newPlans.keys()]);
      const changed = new Set(
        [...ids].filter(
          (id) => planFingerprint(oldPlans.get(id)) !== planFingerprint(newPlans.get(id)),
        ),
      );
      if (!changed.size) return this.snapshot();
      const record = {
        before: before.filter((p) => changed.has(p.id)),
        after: structuredClone(next.tasks.filter((p) => changed.has(p.id))),
      };
      return this.write(next, undefined, () => {
        this.planUndo = record;
      });
    });
  }
  async undoPlanChange() {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      if (!this.canUndoPlan()) throw new Error('这些计划后来已被修改或撤销记录已失效，无法撤销');
      const record = this.planUndo!,
        next = this.state;
      const ids = new Set([...record.before, ...record.after].map((p) => p.id.toUpperCase()));
      next.tasks = next.tasks.filter((p) => !ids.has(p.id.toUpperCase()));
      next.tasks.push(...structuredClone(record.before));
      validatePlans(next);
      return this.write(next, undefined, () => {
        this.planUndo = undefined;
      });
    });
  }
  async saveTask(input: Partial<StudyTask> & { title: string }) {
    return this.changePlans((s) => {
      const existing = s.tasks.find((t) => t.id === input.id);
      const now = swiftNow();
      const t: StudyTask = existing
        ? { ...existing, ...input }
        : {
            id: input.id ?? id(),
            content: '',
            kind: '任务',
            materialIDs: [],
            startsAt: now,
            isAllDay: true,
            showOnCalendar: true,
            origin: 'activity',
            hasExecutionTime: true,
            location: '',
            showInMonth: false,
            completionRequired: true,
            deadlineIsAllDay: true,
            exceptions: [],
            ...input,
          };
      t.id = input.id ?? existing?.id ?? id();
      t.title = requiredText(t.title);
      this.course(s, t.courseID);
      if (t.materialIDs.some((mid) => !s.materials.some((m) => m.id === mid)))
        throw new Error('计划关联资料不存在');
      if (t.endsAt !== undefined && dateMs(t.endsAt) < dateMs(t.startsAt))
        throw new Error('结束时间早于开始');
      if (existing?.origin === 'fixed' || existing?.repeatRule) {
        const changed = Object.keys(input).filter(
          (k) =>
            !['id', 'title', 'completedAt', 'archivedAt'].includes(k) &&
            JSON.stringify(input[k]) !== JSON.stringify(existing[k]),
        );
        if (changed.length) throw new Error('固定课表与重复规则暂仅支持保留和状态修改');
      }
      if (existing) s.tasks[s.tasks.findIndex((v) => v.id === t.id)] = t;
      else s.tasks.push(t);
    }, input.archivedAt != null);
  }
  async deleteTasks(ids: string[]) {
    return this.changePlans((s) => {
      s.tasks = s.tasks.filter((t) => !ids.includes(t.id));
    });
  }
  async resolveMaterial(materialID: string) {
    const m = this.stateValue.materials.find((m) => m.id === materialID);
    if (!m) throw new Error('资料不存在');
    if (m.isMissing) throw new Error('资料文件缺失');
    const p = m.isManaged
      ? await safePath(this.root, m.storedPath)
      : await safeExternal(m.storedPath);
    if (!(await fs.stat(p)).isFile()) throw new Error('不是普通文件');
    return p;
  }
  private scan() {
    return scanLibraryFiles(this.root);
  }
  private async refreshObservations(entries?: ReadonlyMap<string, Entry>) {
    const next = await collectObservations(this.root, this.stateValue, this.observations, entries);
    const data = JSON.stringify(next);
    if (data === JSON.stringify(this.observations)) return;
    await atomicWrite(this.root, '.desktop-observations.json', data);
    this.observations = next;
  }
  async sync() {
    return this.serial(async () => {
      await this.synchronize();
      return this.snapshot();
    });
  }
  private async assertRestoreSettled() {
    if (await exists(await safePath(this.root, '.desktop-restore.json', true)))
      throw new Error('备份恢复尚未完成，已暂停资料库写入，请退出后重新打开');
  }
  private async synchronize(requireFiles = true) {
    await this.assertRestoreSettled();
    const recovered = await recoverTransaction(this.root);
    await this.verifyIndex();
    // Recovery can move files even if the caller only asked to edit a title.
    if (!requireFiles && !recovered) return;
    const entries = await this.scan();
    const s = this.state;
    await reconcileIndex(s, entries, this.observations);
    if (digest(JSON.stringify(s)) !== this.revision) {
      const validated = decodeLibrary(s);
      const data = JSON.stringify(validated, null, 2) + '\n';
      await this.verifyIndex();
      await atomicWrite(this.root, 'library.json', data, true);
      this.publish(validated, digest(data));
      this.onChanged?.(this.snapshot());
    }
    await this.refreshObservations(entries);
  }
  async backup(destination: string) {
    return this.serial(async () => {
      await this.synchronize();
      await copyLibrary(this.root, destination, true);
      return destination;
    });
  }
  async restoreBackup(source: string | RestoreSource) {
    return this.serial(async () => {
      await this.synchronize();
      this.mutationGuard.getStore()?.check();
      const expected = this.revision;
      const confirmed = typeof source === 'string' ? await inspectRestoreSource(source) : source;
      await restoreBackupTransaction(this.root, confirmed.path, {
        prepare: async (from, stage) => {
          if (from !== confirmed.path) throw new Error('备份路径已变化，请重新选择');
          await copyLibrary(confirmed, stage);
          const prepared = await Repository.open(stage);
          await prepared.close();
        },
        guard: async () => {
          this.mutationGuard.getStore()?.check();
          const disk = decodeLibrary(
            JSON.parse(await fs.readFile(path.join(this.root, 'library.json'), 'utf8')),
          );
          if (digest(JSON.stringify(disk)) !== expected)
            throw new Error('资料库在恢复期间发生变化，请重新确认');
        },
      });
      await this.loadIndex();
      this.workspaceIdentity = randomUUID();
      this.planUndo = undefined;
      this.timetableUndo = undefined;
      this.observations = {};
      const removed = await safePath(this.root, '.desktop-removed.json', true);
      this.removed = new Set(
        (await exists(removed)) ? JSON.parse(await fs.readFile(removed, 'utf8')) : [],
      );
      await this.refreshObservations();
      this.onChanged?.(this.snapshot());
      return this.snapshot();
    });
  }
}
/** Copies all managed/orphan files and history. The source is never opened for writing. */
export async function copyLibrary(
  source: string | RestoreSource,
  destination: string,
  owned = false,
): Promise<void> {
  const from = await fs.realpath(typeof source === 'string' ? source : source.path);
  const confirmed = typeof source === 'string' ? undefined : source;
  let to = await safeExternal(path.resolve(destination), true);
  // Resolve existing ancestors before checking containment: filesystem casing
  // must not turn an apparently external destination into part of the source.
  let ancestor = to;
  while (!(await exists(ancestor))) ancestor = path.dirname(ancestor);
  to = path.join(await fs.realpath(ancestor), path.relative(ancestor, to));
  if (to === from || to.startsWith(from + path.sep) || from.startsWith(to + path.sep))
    throw new Error('目标必须在原资料库之外');
  if (await exists(to)) {
    if ((await fs.readdir(to)).length) throw new Error('目标目录必须为空');
  }
  const assertSourceSettled = async () => {
    if (!confirmed && !owned) await assertNotPendingBackup(from);
    await assertNativeLibrarySettled(from);
    for (const name of ['.desktop-transaction.json', '.desktop-restore.json'])
      if (await exists(await safePath(from, name, true)))
        throw new Error('原库有未完成事务，请先用原版打开恢复');
    if (confirmed) {
      const current = await inspectRestoreSource(from);
      if (current.path !== confirmed.path || current.manifestSHA256 !== confirmed.manifestSHA256)
        throw new Error('升级备份已变化，请重新确认');
      return current.integrity;
    }
  };
  const integrity = await assertSourceSettled();
  const verified = integrity ? new Map<string, string>() : undefined;
  await fs.mkdir(to, { recursive: true });
  const before = await fs.readFile(await safePath(from, 'library.json', true), 'utf8');
  if (confirmed?.indexSHA256 && digest(before) !== confirmed.indexSHA256)
    throw new Error('备份索引已变化，请重新预览');
  const state = decodeLibrary(JSON.parse(before));
  const stage = path.join(path.dirname(to), '.teachshelf-import-' + randomUUID());
  await fs.mkdir(stage, { mode: 0o700 });
  try {
    const copy = async (src: string, dst: string) => {
      const st = await fs.lstat(src);
      if (st.isSymbolicLink()) throw new Error('资料库包含符号链接：' + src);
      if (st.isDirectory()) {
        await fs.mkdir(dst);
        for (const child of await fs.readdir(src))
          await copy(path.join(src, child), path.join(dst, child));
      } else if (st.isFile()) {
        await fs.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
        const after = await fs.stat(src);
        const hash = await digestFile(dst);
        if (
          st.size !== after.size ||
          st.mtimeMs !== after.mtimeMs ||
          (await digestFile(src)) !== hash
        )
          throw new Error('复制时原文件发生变化，请关闭原版再试');
        verified?.set(dst, hash);
      } else throw new Error('不支持特殊文件：' + src);
    };
    for (const name of await fs.readdir(from)) {
      if (
        name === '.teachshelf.lock' ||
        name === '.desktop-writer.lock' ||
        [
          '.desktop-observations.json',
          '.desktop-removed.json',
          '.desktop-transaction.json',
        ].includes(name) ||
        name.startsWith('.index-') ||
        name.startsWith('.backup-') ||
        /^\.desktop-copy-[0-9a-f-]+$/.test(name) ||
        /^\.desktop-[0-9a-f-]+\.tmp$/.test(name)
      )
        continue;
      await copy(path.join(from, name), path.join(stage, name));
    }
    await assertSourceSettled();
    if ((await fs.readFile(path.join(from, 'library.json'), 'utf8')) !== before)
      throw new Error('复制期间原索引已变化，请关闭原版再试');
    if (integrity && verified) await prepareUpgradeRestore(stage, verified, integrity);
    else {
      for (const m of state.materials)
        if (m.isManaged && !m.isMissing && !(await exists(await safePath(stage, m.storedPath))))
          throw new Error('原索引引用文件缺失：' + m.originalName);
    }
    await atomicWrite(
      stage,
      marker,
      JSON.stringify({ version: 1, importedAt: new Date().toISOString(), source: from }),
    );
    await assertSourceSettled();
    await fs.rmdir(to);
    await fs.rename(stage, to);
  } catch (e) {
    await fs.rm(stage, { recursive: true, force: true });
    throw e;
  }
}
