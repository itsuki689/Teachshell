import { randomUUID } from 'node:crypto';
import type { LibraryState } from '../../../shared/model.ts';
import { canonical, diffPlans, planChangeMatches } from '../storage/model-comparison.ts';
import type { Repository } from '../storage/repository.ts';
import { mutateRepository } from './repository/mutations.ts';
import { planDTO } from './repository/plans.ts';
import { queryRepository } from './repository/queries.ts';
import { libraryID, libraryRevision, planRevision } from './repository/revisions.ts';
import { lookup, same, uuid, type Args, type Change } from './repository/values.ts';
import { selectTools, validateArguments, type ToolProvider } from './tools.ts';

export { libraryID, libraryRevision, planRevision } from './repository/revisions.ts';

function swiftNames() {
  return [
    'context',
    'list_plans',
    'get_plan',
    'list_occurrences',
    'search_materials',
    'create_plan',
    'update_plan',
    'set_plan_status',
    'delete_plan',
    'undo_change',
    'list_courses',
    'get_course',
    'create_course',
    'update_course',
    'delete_course',
    'list_materials',
    'get_material',
    'update_material',
    'move_materials',
    'remove_materials',
    'list_material_folders',
    'get_material_folder',
    'create_material_folder',
    'update_material_folder',
    'dissolve_material_folder',
  ].map((name) => 'teachshelf_' + name);
}
export function createRepositoryTools(getRepository: () => Repository): ToolProvider {
  const definitions = selectTools(swiftNames());
  let queue: Promise<unknown> = Promise.resolve();
  let historyWorkspace: string | undefined;
  let history: Change[] = [];
  const execute = async (name: string, args: Args) => {
    const definition = definitions.find((t) => t.name === name);
    if (!definition) throw new Error('未支持的工具');
    validateArguments(args, definition.inputSchema);
    const repo = getRepository();
    // An in-place restore keeps the Repository and root but starts a new workspace.
    const workspace = repo.workspaceID;
    if (historyWorkspace !== workspace) {
      historyWorkspace = workspace;
      history = [];
    }
    const checkWorkspace = () => {
      if (getRepository() !== repo || repo.workspaceID !== workspace)
        throw new Error('资料库已切换');
    };
    await repo.sync();
    checkWorkspace();
    const state = repo.state,
      libID = libraryID(repo);
    const short = name.replace(/^teachshelf_/, '');
    const readonly = definition.annotations?.readOnlyHint === true;
    const envelope = (result: Args, s: LibraryState) => ({
      ...result,
      library_id: libID,
      library_revision: libraryRevision(s),
    });

    if (readonly) return envelope(queryRepository(short, args, state, repo.root), state);

    if (args.library_id !== libID) throw new Error('资料库已切换，请重新查询 library_id');
    const isPlan = [
      'create_plan',
      'update_plan',
      'set_plan_status',
      'delete_plan',
      'undo_change',
    ].includes(short);
    const change =
      short === 'undo_change' ? history.find((c) => same(c.id, String(args.change_id))) : undefined;
    const existing =
      isPlan && !['create_plan', 'undo_change'].includes(short)
        ? lookup(state.tasks, args.id, '计划')
        : undefined;
    if (short === 'undo_change' && !change) throw new Error('撤销记录不存在或已过期');
    let mutationBefore = state;
    const guard = (current: LibraryState) => {
      checkWorkspace();
      if (!isPlan && args.expected_library_revision !== libraryRevision(current))
        throw new Error('revision_conflict：课程资料或关联计划已变化，请重新查询');
      if (existing) {
        const p = current.tasks.find((p) => p.id === existing.id);
        if (!p || args.expected_revision !== planRevision(p))
          throw new Error('revision_conflict：计划已变化，请重新查询');
      }
      if (short === 'create_plan' && current.tasks.some((p) => same(p.id, uuid(args.request_id))))
        throw new Error('request_id 已存在，不会重复创建');
      if (
        short === 'create_course' &&
        current.courses.some((c) => same(c.id, uuid(args.request_id)))
      )
        throw new Error('request_id 已存在，不会重复创建');
      if (
        short === 'create_material_folder' &&
        current.materialFolders.some((f) => same(f.id, uuid(args.request_id)))
      )
        throw new Error('request_id 已存在，不会重复创建');
      if (change && !planChangeMatches(current.tasks, change))
        throw new Error('计划后来已修改，不能撤销覆盖');
      mutationBefore = structuredClone(current);
    };
    guard(state);

    const { result, after } = await repo.withMutationGuard(guard, () =>
      mutateRepository(repo, short, args, state, existing, change),
    );
    if (change) history = history.filter((c) => c !== change);
    if (!isPlan) {
      const changed =
        JSON.stringify(canonical(mutationBefore)) !== JSON.stringify(canonical(after));
      return envelope({ ...result, changed }, after);
    }
    const edits = diffPlans(mutationBefore.tasks, after.tasks);
    if (edits) {
      const saved: Change = { id: randomUUID().toUpperCase(), ...edits };
      history.push(saved);
      if (history.length > 50) history.shift();
      result.change_id = saved.id;
      result.plans = saved.after.map((p) => planDTO(p));
      result.deleted_ids = saved.before
        .filter((p) => !saved.after.some((a) => a.id === p.id))
        .map((p) => p.id);
    }
    return envelope({ ...result, changed: !!edits }, after);
  };
  return {
    definitions,
    execute: (name, args) => {
      const result = queue.then(() => execute(name, args));
      queue = result.catch(() => {});
      return result;
    },
  };
}
