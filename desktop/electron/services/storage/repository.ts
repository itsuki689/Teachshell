import fs from 'node:fs/promises';
import { emptyLibrary, type LibraryState } from '../../../shared/model.ts';
import { safeExternal, safePath } from '../filesystem/paths.ts';
import { courseOperations } from './operations/course.ts';
import { folderOperations } from './operations/folder.ts';
import { materialOperations } from './operations/material.ts';
import { planOperations } from './operations/plan.ts';
import { preferenceOperations } from './operations/preference.ts';
import { timetableOperations } from './operations/timetable.ts';
import { StorageEngine, type OpenOptions } from './storage-engine.ts';
import type { RestoreSource } from './upgrade-backup.ts';

export { copyLibrary } from './copy-library.ts';

/** Stable entry point for desktop IPC, plugins, and MCP. Each instance owns its undo history. */
export class Repository extends StorageEngine {
  private constructor(root: string) {
    super(root);
  }
  static open(input: string, options?: OpenOptions) {
    return Repository.openStorage(input, (root) => new Repository(root), options);
  }
  restoreBackup(source: string | RestoreSource) {
    return this.restore(source, Repository.open);
  }

  get appearance() {
    return this.current.appearance;
  }
  materialOriginalName(id: string) {
    return this.current.materials.find((m) => m.id === id)?.originalName;
  }
  get reminderState(): LibraryState {
    const { courses, tasks, timetableTerms, accentColor, reminders } = this.current;
    return {
      ...emptyLibrary(),
      ...structuredClone({ courses, tasks, timetableTerms, accentColor, reminders }),
    };
  }
  async resolveMaterial(materialID: string) {
    const m = this.current.materials.find((m) => m.id === materialID);
    if (!m) throw new Error('资料不存在');
    if (m.isMissing) throw new Error('资料文件缺失');
    const p = m.isManaged
      ? await safePath(this.root, m.storedPath)
      : await safeExternal(m.storedPath);
    if (!(await fs.stat(p)).isFile()) throw new Error('不是普通文件');
    return p;
  }

  protected undoState(state: LibraryState) {
    return {
      canUndoPlan: this.plan.canUndo(state),
      canUndoTimetable: this.timetable.canUndo(state),
    };
  }
  protected resetUndo() {
    this.plan.resetUndo();
    this.timetable.resetUndo();
  }

  private readonly store = this.operationStore();

  private readonly course = courseOperations(this.store);
  createCourse = this.course.createCourse;
  updateCourse = this.course.updateCourse;
  reorderCourse = this.course.reorderCourse;
  deleteCourse = this.course.deleteCourse;
  setHomeworkFolder = this.course.setHomeworkFolder;

  private readonly material = materialOperations(this.store);
  relinkMaterial = this.material.relinkMaterial;
  reorderMaterials = this.material.reorderMaterials;
  importFiles = this.material.importFiles;
  updateMaterial = this.material.updateMaterial;
  moveMaterials = this.material.moveMaterials;
  removeMaterials = this.material.removeMaterials;
  listMaterialVersions = this.material.listMaterialVersions;
  restoreMaterialVersion = this.material.restoreMaterialVersion;

  private readonly folder = folderOperations(this.store);
  createFolder = this.folder.createFolder;
  updateFolder = this.folder.updateFolder;
  dissolveFolder = this.folder.dissolveFolder;

  private readonly preference = preferenceOperations(this.store);
  saveAppearance = this.preference.saveAppearance;
  saveReminders = this.preference.saveReminders;
  saveQuickPlanCreation = this.preference.saveQuickPlanCreation;
  saveToolbarSettings = this.preference.saveToolbarSettings;

  private readonly plan = planOperations(this.store);
  restorePlanChanges = this.plan.restorePlanChanges;
  createQuickPlan = this.plan.createQuickPlan;
  savePlan = this.plan.savePlan;
  setPlanOccurrenceTime = this.plan.setPlanOccurrenceTime;
  setPlanStatus = this.plan.setPlanStatus;
  deletePlan = this.plan.deletePlan;
  undoPlanChange = this.plan.undoPlanChange;
  saveTask = this.plan.saveTask;
  deleteTasks = this.plan.deleteTasks;

  private readonly timetable = timetableOperations(this.store);
  importTimetable = this.timetable.importTimetable;
  saveTimetableSettings = this.timetable.saveTimetableSettings;
  deleteTimetableTerm = this.timetable.deleteTimetableTerm;
  cancelTimetableClass = this.timetable.cancelTimetableClass;
  restoreTimetableClass = this.timetable.restoreTimetableClass;
  rescheduleTimetableClass = this.timetable.rescheduleTimetableClass;
  restoreTimetableMove = this.timetable.restoreTimetableMove;
  setTimetableMeetingMonthVisible = this.timetable.setTimetableMeetingMonthVisible;
  updateTimetableMeeting = this.timetable.updateTimetableMeeting;
  setTimetableMeetingColor = this.timetable.setTimetableMeetingColor;
  deleteTimetableMeeting = this.timetable.deleteTimetableMeeting;
  undoTimetableChange = this.timetable.undoTimetableChange;
}
