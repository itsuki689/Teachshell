import { randomUUID } from 'node:crypto';
import {
  assertID,
  dateMs,
  requiredText,
  swiftNow,
  type LibraryState,
  type StudyTask,
  type SwiftDate,
} from '../../../../shared/model.ts';
import type { PlanEditScope, PlanStatus } from '../../../../shared/plans.ts';
import { quickPlanValues, type QuickPlanInput } from '../../../../shared/schedule-quick-add.ts';
import {
  saveAdvancedPlan,
  changePlanStatus,
  removeAdvancedPlan,
  validatePlans,
  setPlanOccurrenceTime,
} from '../../../../shared/plan-mutations.ts';
import { assertCourse } from './placement.ts';
import type { OperationStore } from '../storage-engine.ts';
import { diffPlans, planChangeMatches, type PlanChange } from '../model-comparison.ts';

export function planOperations(store: Pick<OperationStore, 'mutate' | 'mutateMetadata'>) {
  let undo: PlanChange | undefined;
  /** Keep only the latest actual plan edit, including every ID in a future-series split. */
  function changePlans(change: (state: LibraryState) => unknown, requireFiles = false) {
    return store.mutateMetadata((next) => {
      const before = structuredClone(next.tasks);
      change(next);
      const record = diffPlans(before, next.tasks);
      if (!record) return false;
      return () => {
        undo = record;
      };
    }, requireFiles);
  }

  return {
    canUndo: (state: LibraryState) => !!undo && planChangeMatches(state.tasks, undo),
    resetUndo: () => {
      undo = undefined;
    },
    restorePlanChanges(before: StudyTask[], after: StudyTask[]) {
      return store.mutate((state) => {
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
    },
    createQuickPlan(input: QuickPlanInput) {
      const values = quickPlanValues(input);
      return changePlans((state) => {
        if (state.allowQuickPlans === false) throw new Error('快捷添加已关闭');
        saveAdvancedPlan(state, values);
      });
    },
    async savePlan(
      input: Partial<StudyTask>,
      scope: PlanEditScope = 'all',
      originalDate?: SwiftDate,
    ) {
      return changePlans(
        (s) => saveAdvancedPlan(s, input, scope, originalDate),
        input.archivedAt != null,
      );
    },
    async setPlanOccurrenceTime(
      id: string,
      originalDate: SwiftDate,
      day: SwiftDate,
      range: { start: number; end: number },
    ) {
      return changePlans((state) => setPlanOccurrenceTime(state, id, originalDate, day, range));
    },
    async setPlanStatus(
      planID: string,
      status: PlanStatus,
      scope: PlanEditScope = 'all',
      originalDate?: SwiftDate,
    ) {
      return changePlans(
        (s) => changePlanStatus(s, planID, status, scope, originalDate),
        status === 'archive' || status === 'unarchive',
      );
    },
    async deletePlan(planID: string, scope: PlanEditScope = 'all', originalDate?: SwiftDate) {
      return changePlans((s) => removeAdvancedPlan(s, planID, scope, originalDate));
    },
    async undoPlanChange() {
      return store.mutateMetadata((next) => {
        if (!undo || !planChangeMatches(next.tasks, undo))
          throw new Error('这些计划后来已被修改或撤销记录已失效，无法撤销');
        const record = undo;
        const ids = new Set([...record.before, ...record.after].map((p) => p.id.toUpperCase()));
        next.tasks = next.tasks.filter((p) => !ids.has(p.id.toUpperCase()));
        next.tasks.push(...structuredClone(record.before));
        validatePlans(next);
        return () => {
          undo = undefined;
        };
      }, true);
    },
    async saveTask(input: Partial<StudyTask> & { title: string }) {
      return changePlans((s) => {
        const existing = s.tasks.find((t) => t.id === input.id);
        const now = swiftNow();
        const t: StudyTask = existing
          ? { ...existing, ...input }
          : {
              id: input.id ?? randomUUID().toUpperCase(),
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
        t.id = input.id ?? existing?.id ?? randomUUID().toUpperCase();
        t.title = requiredText(t.title);
        assertCourse(s, t.courseID);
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
    },
    async deleteTasks(ids: string[]) {
      return changePlans((s) => {
        s.tasks = s.tasks.filter((t) => !ids.includes(t.id));
      });
    },
  };
}
