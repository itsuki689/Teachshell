import type { WorkspaceGuard } from '../../../shared/api';
import {
  dateMs,
  type AssignmentProgress,
  type StudyTask,
  type SwiftDate,
} from '../../../shared/model';
import type { PlanOccurrence, PlanStatus } from '../../../shared/plans';

export type PlanAction = Exclude<PlanStatus, AssignmentProgress> | 'delete';
export interface PlanOperation {
  task: StudyTask;
  occurrence?: PlanOccurrence;
  action: PlanAction;
  guard?: WorkspaceGuard;
}

export function label(value: SwiftDate) {
  return new Date(dateMs(value)).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
export function repeatLabel(task: StudyTask) {
  const r = task.repeatRule;
  return r
    ? `每 ${r.interval} ${r.frequency === 'daily' ? '天' : r.frequency === 'weekly' ? '周' : '月'}`
    : '';
}
