import type { Snapshot } from '../../../../shared/api.ts';
import {
  swiftNow,
  type LibraryState,
  type Course,
  type Material,
  type MaterialFolder,
  type StudyTask,
} from '../../../../shared/model.ts';
import { planSnapshot, type PlanEditScope, type PlanStatus } from '../../../../shared/plans.ts';
import type { Repository } from '../../storage/repository.ts';
import { courseDTO, folderDTO, materialDTO } from './materials.ts';
import { occurrence, patchPlan } from './plans.ts';
import { hex, lookup, optionalID, uuid, type Args, type Change } from './values.ts';

/** Called inside the provider's mutation guard. Always return the actual committed state. */
export async function mutateRepository(
  repo: Repository,
  short: string,
  args: Args,
  state: LibraryState,
  existing?: StudyTask,
  change?: Change,
) {
  let result: Args = {};
  let snapshot: Snapshot;
  const fields = (args.fields ?? args.patch ?? {}) as Args;
  const scope = (args.scope ?? 'all') as PlanEditScope,
    original = existing ? occurrence(args, existing) : undefined;
  if (existing && scope !== 'all' && original === undefined)
    throw new Error('本次或本次及以后的操作需要 original_date');
  const ids = () => {
    const values = (args.ids as unknown[]).map((v) => lookup(state.materials, v, '资料').id);
    if (!values.length || new Set(values).size !== values.length)
      throw new Error('资料 ID 必须存在且不重复');
    return values;
  };
  switch (short) {
    case 'create_course':
    case 'update_course': {
      const patch: Partial<Course> = {};
      for (const key of ['name', 'semester', 'teacher'] as const)
        if (key in fields) patch[key] = String(fields[key]);
      if ('color_hex' in fields) patch.colorHex = hex(fields.color_hex);
      if ('archived' in fields) patch.isArchived = fields.archived as boolean;
      const id =
        short === 'create_course'
          ? uuid(args.request_id)
          : lookup(state.courses, args.id, '课程').id;
      snapshot =
        short === 'create_course'
          ? await repo.createCourse({ ...patch, id })
          : await repo.updateCourse(id, patch);
      result = {
        course: courseDTO(snapshot.state, lookup(snapshot.state.courses, id, '课程')),
      };
      break;
    }
    case 'delete_course': {
      const c = lookup(state.courses, args.id, '课程');
      snapshot = await repo.deleteCourse(c.id);
      result = { deleted_course_id: c.id, files_preserved: true };
      break;
    }
    case 'update_material': {
      const m = lookup(state.materials, args.id, '资料'),
        patch: Partial<Material> & { filename?: string } = {};
      for (const key of ['title', 'category', 'tags', 'notes', 'filename'] as const)
        if (key in fields) patch[key] = String(fields[key]);
      if ('favorite' in fields) patch.isFavorite = fields.favorite as boolean;
      snapshot = await repo.updateMaterial(m.id, patch);
      result = {
        material: materialDTO(snapshot.state, lookup(snapshot.state.materials, m.id, '资料'), true),
      };
      break;
    }
    case 'move_materials': {
      const selected = ids(),
        cid = optionalID(args.course_id),
        fid = optionalID(args.folder_id);
      snapshot = await repo.moveMaterials(
        selected,
        cid ? lookup(state.courses, cid, '课程').id : undefined,
        fid ? lookup(state.materialFolders, fid, '文件夹').id : undefined,
      );
      result = {
        materials: snapshot.state.materials
          .filter((m) => selected.includes(m.id))
          .map((m) => materialDTO(snapshot.state, m)),
      };
      break;
    }
    case 'remove_materials': {
      const selected = ids();
      snapshot = await repo.removeMaterials(selected);
      result = { removed_ids: selected.sort(), files_preserved: true };
      break;
    }
    case 'create_material_folder': {
      const id = uuid(args.request_id),
        cid = optionalID(args.course_id),
        pid = optionalID(args.parent_id);
      snapshot = await repo.createFolder({
        id,
        name: String(args.name),
        courseID: cid ? lookup(state.courses, cid, '课程').id : undefined,
        parentID: pid ? lookup(state.materialFolders, pid, '文件夹').id : undefined,
        colorHex:
          args.color_hex === undefined || args.color_hex === null ? undefined : hex(args.color_hex),
      });
      result = {
        folder: folderDTO(snapshot.state, lookup(snapshot.state.materialFolders, id, '文件夹')),
      };
      break;
    }
    case 'update_material_folder': {
      const f = lookup(state.materialFolders, args.id, '文件夹'),
        patch: Partial<MaterialFolder> = {};
      if ('name' in fields) patch.name = String(fields.name);
      if ('color_hex' in fields)
        patch.colorHex = fields.color_hex === null ? undefined : hex(fields.color_hex);
      if ('course_id' in fields)
        patch.courseID =
          fields.course_id === null
            ? undefined
            : lookup(state.courses, fields.course_id, '课程').id;
      if ('parent_id' in fields)
        patch.parentID =
          fields.parent_id === null
            ? undefined
            : lookup(state.materialFolders, fields.parent_id, '文件夹').id;
      snapshot = await repo.updateFolder(f.id, patch);
      result = {
        folder: folderDTO(snapshot.state, lookup(snapshot.state.materialFolders, f.id, '文件夹')),
      };
      break;
    }
    case 'dissolve_material_folder': {
      const f = lookup(state.materialFolders, args.id, '文件夹');
      snapshot = await repo.dissolveFolder(f.id);
      result = { dissolved_folder_id: f.id, files_preserved: true };
      break;
    }
    case 'create_plan': {
      const initial: StudyTask = {
        id: uuid(args.request_id),
        title: '',
        content: '',
        kind: '自主规划',
        materialIDs: [],
        startsAt: swiftNow(),
        isAllDay: false,
        showOnCalendar: true,
        hasExecutionTime: false,
        origin: 'activity',
        location: '',
        showInMonth: false,
        completionRequired: true,
        deadlineIsAllDay: false,
        exceptions: [],
      };
      snapshot = await repo.savePlan(patchPlan(state, initial, fields));
      break;
    }
    case 'update_plan': {
      if (scope === 'thisOccurrence' && ('repeat_rule' in fields || 'origin' in fields))
        throw new Error('仅本次不能修改重复规则或计划类型');
      const effective = scope === 'all' ? existing! : planSnapshot(existing!, original!);
      snapshot = await repo.savePlan(patchPlan(state, effective, fields), scope, original);
      break;
    }
    case 'set_plan_status':
      snapshot = await repo.setPlanStatus(existing!.id, args.action as PlanStatus, scope, original);
      break;
    case 'delete_plan':
      snapshot = await repo.deletePlan(existing!.id, scope, original);
      break;
    case 'undo_change': {
      snapshot = await repo.restorePlanChanges(change!.before, change!.after);
      break;
    }
    default:
      throw new Error('未支持的工具');
  }

  return { result, after: snapshot.state };
}
