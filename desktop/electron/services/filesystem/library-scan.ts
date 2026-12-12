import fs from 'node:fs/promises';
import path from 'node:path';
import { identity, safePath } from './paths.ts';

export interface Observation {
  path: string;
  identity: string;
  size: number;
}
export interface Entry extends Observation {
  directory: boolean;
}

/** Bound outstanding stats even in a very wide directory. Revalidate each
 * directory before descending and keep traversal order independent of I/O order. */
export async function scanLibraryFiles(root: string) {
  const entries = new Map<string, Entry>();
  async function walk(rel: string): Promise<void> {
    const directory = await safePath(root, rel, true);
    const children = (await fs.readdir(directory, { withFileTypes: true })).filter(
      (e) => !e.name.startsWith('.') && !e.isSymbolicLink(),
    );
    const batchSize = 32;
    for (let i = 0; i < children.length; i += batchSize) {
      const batch = children.slice(i, i + batchSize);
      const stats = await Promise.all(batch.map((e) => fs.lstat(path.join(directory, e.name))));
      for (const [j, stat] of stats.entries()) {
        if (!stat.isDirectory() && !stat.isFile()) continue;
        const relative = rel + '/' + batch[j].name;
        entries.set(relative, {
          path: relative,
          identity: identity(stat),
          size: stat.size,
          directory: stat.isDirectory(),
        });
        if (stat.isDirectory()) await walk(relative);
      }
    }
  }
  await walk('files');
  return entries;
}
