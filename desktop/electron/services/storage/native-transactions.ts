import fs from 'node:fs/promises';
import path from 'node:path';

// These journals belong to Swift. Only the original app may settle its directory generations.
const journals = [
  '.physical-storage.jsonl',
  '.physical-storage.json',
  '.material-relocation.json',
  '.backup-restore.json',
] as const;

export async function assertNativeLibrarySettled(root: string): Promise<void> {
  for (const name of journals) {
    try {
      // Even malformed journals, directories and dangling symlinks must block import.
      await fs.lstat(path.join(root, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    throw new Error(
      `资料库有未完成的原生事务（${name}），请先用原生课屿打开恢复，正常退出后再复制导入。`,
    );
  }
}
