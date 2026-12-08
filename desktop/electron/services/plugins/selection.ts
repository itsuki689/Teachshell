import path from 'node:path';
import { pluginActionLimits, type PluginActionDefinition } from '../../../plugin-sdk/contracts.ts';
import type { ExternalActionInput } from '../../../plugin-sdk/external.ts';
import type { LibraryState, StudyTask } from '../../../shared/model.ts';

function select<T extends { id: string }>(rows: readonly T[], ids: readonly string[]): T[] {
  const byID = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => {
    const row = byID.get(id);
    if (!row) throw new Error('所选条目已变化，请重新选择');
    return row;
  });
}
function planStatus(task: StudyTask) {
  if (task.archivedAt != null) return 'archived' as const;
  if (task.cancelledAt != null) return 'cancelled' as const;
  if (task.completedAt != null) return 'completed' as const;
  return 'active' as const;
}
export function selectionInput(
  action: PluginActionDefinition,
  state: LibraryState,
  ids: readonly string[],
): ExternalActionInput {
  if (!ids.length || ids.length > pluginActionLimits.selection || new Set(ids).size !== ids.length)
    throw new Error('请选择 1 至 100 个不同的条目');
  let input: ExternalActionInput;
  if (action.target === 'materials') {
    input = {
      actionID: action.id,
      target: 'materials',
      items: select(state.materials, ids).map((m) => ({
        title: m.title,
        originalName: path.win32.basename(m.originalName),
        category: m.category,
        size: m.size,
      })),
    };
  } else {
    const courses = new Map(state.courses.map((c) => [c.id, c.name]));
    input = {
      actionID: action.id,
      target: 'plans',
      items: select(state.tasks, ids).map((task) => ({
        title: task.title,
        kind: task.kind,
        courseName: courses.get(task.courseID ?? '') ?? null,
        status: planStatus(task),
      })),
    };
  }
  if (Buffer.byteLength(JSON.stringify(input)) > pluginActionLimits.inputBytes)
    throw new Error('所选条目信息超过 256 KiB，请减少选择数量');
  return input;
}
