import type { Snapshot } from '../../../../shared/api.ts';
import type { LibraryState, SwiftDate } from '../../../../shared/model.ts';
import type {
  TimetableImportSummary,
  TimetableSettingsInput,
  TimetableRescheduleInput,
  TimetableMeetingInput,
} from '../../../../shared/timetable.ts';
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
} from '../../course/timetable.ts';
import { courseDirectory, materialRoot } from '../../filesystem/paths.ts';
import type { FileOp } from '../atomic.ts';
import { planDirectories } from './placement.ts';
import type { OperationStore } from '../storage-engine.ts';

export function timetableOperations(
  store: Pick<OperationStore, 'root' | 'mutate' | 'mutateMetadata'>,
) {
  let undo: { before: LibraryState['timetableTerms']; after: string } | undefined;
  function canUndo(state: LibraryState) {
    return !!undo && undo.after === JSON.stringify(state.timetableTerms);
  }
  function changeTimetable(
    change: (state: LibraryState, ops: FileOp[]) => boolean | void | Promise<boolean | void>,
  ) {
    return store.mutate(async (next, ops) => {
      const courseCount = next.courses.length;
      const before = structuredClone(next.timetableTerms);
      if ((await change(next, ops)) === false) return false;
      const after = JSON.stringify(next.timetableTerms);
      if (after === JSON.stringify(before)) {
        // Course creation is independent of the undoable timetable projection.
        if (next.courses.length !== courseCount || ops.length) return;
        return false;
      }
      return () => {
        undo = { before, after };
      };
    });
  }

  return {
    canUndo,
    resetUndo: () => {
      undo = undefined;
    },
    async importTimetable(
      schedule: unknown,
    ): Promise<{ snapshot: Snapshot; summary: TimetableImportSummary }> {
      let summary!: TimetableImportSummary;
      const snapshot = await changeTimetable(async (s, ops) => {
        const previous = new Set(s.courses.map((c) => c.id));
        summary = importUndergraduateTimetable(s, schedule);
        await planDirectories(
          store.root,
          s.courses
            .filter((c) => !previous.has(c.id))
            .flatMap((c) => [materialRoot(s, c.id), courseDirectory(c) + '/作业']),
          ops,
        );
      });
      return { snapshot, summary };
    },
    async saveTimetableSettings(termID: string, input: TimetableSettingsInput) {
      return changeTimetable((s) => updateTimetableSettings(s, termID, input));
    },
    async deleteTimetableTerm(termID: string) {
      return changeTimetable((s) => {
        if (!s.timetableTerms.some((term) => term.id === termID)) throw new Error('学期课表不存在');
        // Course folders, materials and independent plans outlive their timetable.
        s.timetableTerms = s.timetableTerms.filter((term) => term.id !== termID);
      });
    },
    async cancelTimetableClass(termID: string, meetingID: string, date: SwiftDate, reason = '') {
      return changeTimetable((s) => cancelTimetableOccurrence(s, termID, meetingID, date, reason));
    },
    async restoreTimetableClass(termID: string, cancellationID: string) {
      return changeTimetable((s) => restoreTimetableOccurrence(s, termID, cancellationID));
    },
    async rescheduleTimetableClass(
      termID: string,
      meetingID: string,
      date: SwiftDate,
      input: TimetableRescheduleInput,
    ) {
      return changeTimetable((s) =>
        rescheduleTimetableOccurrence(s, termID, meetingID, date, input),
      );
    },
    async restoreTimetableMove(termID: string, rescheduleID: string) {
      return changeTimetable((s) => restoreTimetableReschedule(s, termID, rescheduleID));
    },
    async setTimetableMeetingMonthVisible(termID: string, meetingID: string, visible: boolean) {
      return changeTimetable((s) => setTimetableMonthVisible(s, termID, meetingID, visible));
    },
    async updateTimetableMeeting(termID: string, meetingID: string, input: TimetableMeetingInput) {
      return changeTimetable((s) => updateTimetableMeeting(s, termID, meetingID, input));
    },
    async setTimetableMeetingColor(termID: string, meetingID: string, hex: string | null) {
      return changeTimetable((s) => setTimetableMeetingColor(s, termID, meetingID, hex));
    },
    async deleteTimetableMeeting(termID: string, meetingID: string) {
      return changeTimetable((s) => deleteTimetableMeeting(s, termID, meetingID));
    },
    async undoTimetableChange() {
      return store.mutateMetadata((next) => {
        if (!undo || !canUndo(next)) throw new Error('课表后来已变化，无法撤销');
        // Courses created by an import may already have files or plans attached.
        // Restore only the prior timetable, including exceptions and settings.
        next.timetableTerms = structuredClone(undo.before);
        validateTimetables(next);
        return () => {
          undo = undefined;
        };
      }, true);
    },
  };
}
