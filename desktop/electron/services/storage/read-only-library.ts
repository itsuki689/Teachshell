import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeLibrary } from '../../../shared/model.ts';
import { exists, safeExternal } from '../filesystem/paths.ts';
import { assertNotPendingBackup } from './upgrade-backup.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';

// Never open a Repository in the background. Opening one can migrate files,
// take a writer lock, restore journals or create a missing directory.
export async function libraryIndexRevision(root: string) {
  await safeExternal(root);
  await assertNotPendingBackup(root);
  await assertNativeLibrarySettled(root);
  for (const name of [
    '.desktop-restore.json',
    '.desktop-transaction.json',
    '.desktop-writer.lock',
  ]) {
    if (await exists(path.join(root, name))) throw new Error('资料库正在使用或需要恢复');
  }
  const marker = await fs.lstat(path.join(root, '.teachshelf-electron.json'));
  const index = await fs.lstat(path.join(root, 'library.json'), { bigint: true });
  if (!marker.isFile() || !index.isFile()) throw new Error('资料库索引不可用');
  return [index.dev, index.ino, index.size, index.mtimeNs, index.ctimeNs].join(':');
}

export async function readLibraryIndex(root: string, revision: string) {
  const data = JSON.parse(
    await fs.readFile(await safeExternal(path.join(root, 'library.json')), 'utf8'),
  );
  if ((await libraryIndexRevision(root)) !== revision) throw new Error('资料库已变化');
  return decodeLibrary(data);
}
