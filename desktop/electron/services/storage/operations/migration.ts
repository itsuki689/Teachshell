import path from 'node:path';
import type { LibraryState } from '../../../../shared/model.ts';
import {
  courseDirectory,
  folderDirectory,
  materialRoot,
  materialPath,
} from '../../filesystem/paths.ts';
import type { FileOp } from '../atomic.ts';
import { prepareLegacyHomework } from '../legacy-homework.ts';
import { planDirectories } from './placement.ts';

// Prepare the whole migration against a draft. The engine commits all file and
// index changes together, then publishes the warnings for the opened library.
export async function prepareMigration(root: string, next: LibraryState) {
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
    await planDirectories(root, directories, ops);
    for (const m of next.materials)
      if (m.isManaged && !m.isMissing) {
        const from = m.storedPath;
        const to = materialPath(next, m);
        if (from !== to) {
          await planDirectories(root, [path.posix.dirname(to)], ops);
          ops.push({ kind: 'move', from, to });
          m.storedPath = to;
        }
      }
    next.schemaVersion = 9;
  }
  const homework = await prepareLegacyHomework(root, next, ops);
  if (homework.sourceRoots.length)
    next.desktopLegacyHomeworkMigration = { version: 1, sourceRoots: homework.sourceRoots };

  if (!upgrading && !homework.sourceRoots.length) return;
  const warnings: string[] = [];
  if (upgrading) warnings.push('已在副本中升级旧版课件目录到 schema 9；原资料库保留不变。');
  if (homework.sourceRoots.length)
    warnings.push(
      `已迁移旧作业 ${homework.copied} 个文件、合并 ${homework.deduplicated} 个相同文件；旧目录原件保留，冲突内容另存。`,
    );

  return { ops, warnings };
}
