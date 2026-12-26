import type { LibraryState, StudyTask } from '../../../../shared/model.ts';
import { digest } from '../../storage/atomic.ts';
import { canonical } from '../../storage/model-comparison.ts';
import type { Repository } from '../../storage/repository.ts';

/** Desktop revision namespace intentionally invalidates cached Swift revisions on migration. */
export const planRevision = (plan: StudyTask) =>
  'desktop-v1:' + digest(JSON.stringify(canonical(plan)));
export function libraryRevision(s: LibraryState): string {
  return (
    'desktop-v1:' +
    digest(
      JSON.stringify(
        canonical({
          courses: s.courses,
          materials: s.materials.map((m) => ({ ...m, lastOpenedAt: undefined })),
          materialFolders: s.materialFolders,
          tasks: s.tasks,
          teachingConnections: s.teachingConnections,
          timetableTerms: s.timetableTerms,
          customCategories: s.customCategories,
        }),
      ),
    )
  );
}
export const libraryID = (repository: Repository) => digest(repository.root);
