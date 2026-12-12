import fs from 'node:fs/promises';
import { dialog } from 'electron';
import { z } from 'zod';
import type { DesktopAPI } from '../../../shared/api.ts';
import { previewTimetableImport } from '../../services/course/timetable-preview.ts';
import { courseInput, coursePatch, schemas } from '../validation.ts';
import { oneID, optionalID, scheduleDate, workspaceGuard, type IPCContext } from './context.ts';

export function registerCourseIPC(
  { handle, guarded, getRepository, mainWindow, isUnavailable }: IPCContext,
  importProposal: (id: string) => ReturnType<DesktopAPI['importTimetable']>,
) {
  handle('createCourse', z.tuple([courseInput]), (input) => getRepository().createCourse(input));
  handle('updateCourse', z.tuple([schemas.id, coursePatch]), (id, patch) =>
    getRepository().updateCourse(id, patch),
  );
  handle('deleteCourse', oneID, (id) => getRepository().deleteCourse(id));
  handle(
    'reorderCourse',
    z.tuple([schemas.id, optionalID, schemas.ids, workspaceGuard]),
    (id, beforeID, visibleIDs, guard) =>
      guarded(guard, (repo) => repo.reorderCourse(id, beforeID, visibleIDs)),
  );
  handle('importTimetable', z.tuple([z.string().uuid().optional()]), async (proposalID) => {
    if (proposalID) return importProposal(proposalID);
    // User-selected offline JSON imports remain a core feature, independent of plugins.
    const repo = getRepository();
    const workspace = repo.workspaceID;
    function checkWorkspace() {
      if (isUnavailable() || repo !== getRepository() || workspace !== repo.workspaceID)
        throw new Error('资料库已切换或正在关闭，请重新选择课表');
    }
    const chosen = await dialog.showOpenDialog(mainWindow, {
      title: '导入本科课表 JSON',
      properties: ['openFile'],
      filters: [{ name: '课表 JSON', extensions: ['json'] }],
    });
    if (chosen.canceled) return null;
    const p = chosen.filePaths[0];
    if ((await fs.stat(p)).size > 2 * 1024 * 1024) throw new Error('课表JSON过大');
    const data = JSON.parse(await fs.readFile(p, 'utf8'));
    checkWorkspace();
    // Preview the same reconciled data the write queue will use, including any
    // earlier preference saves and folder renames still waiting for the watcher.
    const snapshot = await repo.sync();
    checkWorkspace();
    const preview = previewTimetableImport(snapshot.state, data);
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: preview.replacing ? 'warning' : 'question',
      title: '课表导入预览',
      message: preview.message,
      detail: preview.detail,
      buttons: ['取消', preview.replacing ? '替换时段' : '导入课表'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response !== 1) return null;
    // Commit only the bytes we previewed. Recheck after queueing and before
    // publishing the transaction, even if another edit raced the confirmation.
    return repo.withRevisionGuard(
      () => {
        checkWorkspace();
        if (repo.revision !== snapshot.revision) throw new Error('资料库已变化，请重新预览课表');
      },
      () => repo.importTimetable(data),
    );
  });
  handle(
    'saveTimetableSettings',
    z.tuple([
      schemas.id,
      z
        .object({
          name: z.string().min(1).max(500).optional(),
          weekOneMonday: scheduleDate.nullish(),
          weekCount: z.number().int().min(1).max(60).optional(),
          endDate: scheduleDate.nullish(),
          sectionTimes: z
            .array(
              z
                .object({
                  section: z.number().int().min(1).max(30),
                  startMinute: z.number().int().min(0).max(1439),
                  endMinute: z.number().int().min(1).max(1440),
                })
                .strict(),
            )
            .max(30)
            .optional(),
        })
        .strict(),
      workspaceGuard.optional(),
    ]),
    (id, input, guard) => guarded(guard, (repo) => repo.saveTimetableSettings(id, input)),
  );
  handle(
    'cancelTimetableClass',
    z.tuple([
      schemas.id,
      schemas.id,
      scheduleDate,
      z.string().max(2000).optional(),
      workspaceGuard.optional(),
    ]),
    (id, mid, date, reason, guard) =>
      guarded(guard, (repo) => repo.cancelTimetableClass(id, mid, date, reason)),
  );
  handle('restoreTimetableClass', z.tuple([schemas.id, schemas.id]), (id, cid) =>
    getRepository().restoreTimetableClass(id, cid),
  );
  handle(
    'rescheduleTimetableClass',
    z.tuple([
      schemas.id,
      schemas.id,
      scheduleDate,
      z
        .object({
          date: scheduleDate,
          startSection: z.number().int().min(1).max(30),
          sectionCount: z.number().int().min(1).max(30),
          classroom: z.string().max(10000),
          startMinute: z.number().int().min(0).max(1439).optional(),
          endMinute: z.number().int().min(1).max(1440).optional(),
        })
        .strict(),
      workspaceGuard.optional(),
    ]),
    (id, mid, date, input, guard) =>
      guarded(guard, (repo) => repo.rescheduleTimetableClass(id, mid, date, input)),
  );
  handle(
    'setTimetableMeetingMonthVisible',
    z.tuple([schemas.id, schemas.id, z.boolean(), workspaceGuard.optional()]),
    (id, mid, visible, guard) =>
      guarded(guard, (repo) => repo.setTimetableMeetingMonthVisible(id, mid, visible)),
  );
  handle(
    'restoreTimetableMove',
    z.tuple([schemas.id, schemas.id, workspaceGuard.optional()]),
    (id, rid, guard) => guarded(guard, (repo) => repo.restoreTimetableMove(id, rid)),
  );
  handle(
    'updateTimetableMeeting',
    z.tuple([
      schemas.id,
      schemas.id,
      z
        .object({
          weekday: z.number().int().min(1).max(7),
          startSection: z.number().int().min(1).max(30),
          sectionCount: z.number().int().min(1).max(30),
          classroom: z.string().max(10000),
          weeks: z.array(z.number().int().min(1).max(60)).min(1).max(60),
        })
        .strict(),
      workspaceGuard,
    ]),
    (id, mid, input, guard) =>
      guarded(guard, (repo) => repo.updateTimetableMeeting(id, mid, input)),
  );
  handle(
    'setTimetableMeetingColor',
    z.tuple([
      schemas.id,
      schemas.id,
      z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .nullable(),
      workspaceGuard,
    ]),
    (id, mid, hex, guard) => guarded(guard, (repo) => repo.setTimetableMeetingColor(id, mid, hex)),
  );
  handle(
    'deleteTimetableMeeting',
    z.tuple([schemas.id, schemas.id, workspaceGuard]),
    (id, mid, guard) => guarded(guard, (repo) => repo.deleteTimetableMeeting(id, mid)),
  );
  handle('undoTimetableChange', z.tuple([workspaceGuard]), (guard) =>
    guarded(guard, (repo) => repo.undoTimetableChange()),
  );
  handle('deleteTimetableTerm', z.tuple([schemas.id, workspaceGuard]), (id, guard) =>
    guarded(guard, (repo) => repo.deleteTimetableTerm(id)),
  );
}
