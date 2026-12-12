import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { decodeLibrary } from '../../../shared/model.ts';
import { exists, safeExternal, safePath } from '../filesystem/paths.ts';
import { atomicWrite, digest, digestFile } from './atomic.ts';

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const integritySchema = z.object({
  indexSHA256: sha256,
  materialsSHA256: sha256,
  contentSHA256: sha256.optional(),
  missingMaterialIDs: z.array(z.string().length(36)),
});
const manifestSchema = z.discriminatedUnion('format', [
  z.object({ format: z.literal(1), complete: z.literal(true) }),
  z.object({ format: z.literal(2), complete: z.literal(true), integrity: integritySchema }),
]);
export type RestoreSource = {
  path: string;
  manifestSHA256?: string;
  indexSHA256?: string;
  integrity?: z.infer<typeof integritySchema>;
};

// Directly opening or importing a Library directory must also reject a
// snapshot still being written. Match only our own reservation here: an
// unrelated backup.json next to an ordinary Library is not a restore request.
export const pendingManifest = JSON.stringify({
  format: 2,
  complete: false,
  creator: 'Teachshell',
});
export async function assertNotPendingBackup(root: string) {
  if (path.basename(root).toLowerCase() !== 'library') return;
  const manifest = path.join(path.dirname(root), 'backup.json');
  const stat = await fs.lstat(manifest).catch(() => undefined);
  if (
    stat?.isFile() &&
    stat.size === Buffer.byteLength(pendingManifest) &&
    (await fs.readFile(manifest, 'utf8').catch(() => undefined)) === pendingManifest
  )
    throw new Error('资料库备份尚未完成，请选择完整备份');
}

/** Keep the confirmation bound to the selected upgrade snapshot, including its missing count. */
export async function inspectRestoreSource(source: string): Promise<RestoreSource> {
  const root = await fs.realpath(await safeExternal(source));
  if (path.basename(root).toLowerCase() !== 'library') return { path: root };
  const file = await safePath(path.dirname(root), 'backup.json', true);
  if (!(await exists(file))) return { path: root };
  if (!(await fs.lstat(file)).isFile()) throw new Error('升级备份清单无效');
  const bytes = await fs.readFile(file);
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(JSON.parse(bytes.toString('utf8')));
  } catch {
    throw new Error('升级备份未完成或清单无效');
  }
  return {
    path: root,
    manifestSHA256: digest(bytes),
    integrity: manifest.format === 2 ? manifest.integrity : undefined,
  };
}

/** Only the source's initial absence can authorize a missing record in the restored copy. */
export async function missingManagedIDs(root: string, index: Buffer) {
  const state = decodeLibrary(JSON.parse(index.toString('utf8')));
  const missing: string[] = [];
  for (const m of state.materials) {
    if (!m.isManaged) continue;
    const file = await safePath(root, m.storedPath);
    if (!(await exists(file))) missing.push(m.id);
  }
  return missing;
}

/** Bind the exact raw index to every managed file (or its absence) in index order.
 * Reuse the digests already verified during copying, even for large video files. */
export async function upgradeIntegrity(root: string, verified: ReadonlyMap<string, string>) {
  const index = await fs.readFile(await safePath(root, 'library.json', true));
  const state = decodeLibrary(JSON.parse(index.toString('utf8')));
  const entries: [string, string | null][] = [];
  const missingMaterialIDs: string[] = [];
  for (const m of state.materials) {
    if (!m.isManaged) continue;
    let hash = verified.get(path.join(root, m.storedPath));
    if (!hash) {
      // Case and Unicode spelling in old indices may differ from the directory listing.
      const file = await safePath(root, m.storedPath);
      if (await exists(file)) hash = await digestFile(file);
      else missingMaterialIDs.push(m.id);
    }
    entries.push([m.id, hash ?? null]);
  }
  const indexSHA256 = digest(index);
  const materialsSHA256 = digest(JSON.stringify([indexSHA256, entries]));
  return { state, integrity: { indexSHA256, materialsSHA256, missingMaterialIDs } };
}

// Also cover homework, chat, version history and unindexed files in multi-library backups.
// Normalize path spelling across APFS and NTFS. The marker and transient caches are regenerated.
export function backupContentDigest(root: string, verified: ReadonlyMap<string, string>) {
  const files: string[] = [];
  for (const [file, hash] of verified) {
    const relative = path.relative(root, file).split(path.sep).join('/').normalize('NFC');
    // Browsing a saved copy can create or change folder metadata. Explicitly
    // managed files are always checked separately in upgradeIntegrity.
    if (/^(\.DS_Store|Thumbs\.db)$/i.test(path.basename(file))) continue;
    if (/^(files|HomeworkFiles|History)\//.test(relative) || relative === '.desktop-chat.json')
      files.push(JSON.stringify([relative, hash]));
  }
  return digest(JSON.stringify(files.sort()));
}

/** Apply missing flags to the private restoration stage only, before any schema migration. */
export async function prepareUpgradeRestore(
  stage: string,
  verified: ReadonlyMap<string, string>,
  expected: z.infer<typeof integritySchema>,
) {
  const { state, integrity: actual } = await upgradeIntegrity(stage, verified);
  if (
    actual.indexSHA256 !== expected.indexSHA256 ||
    (expected.contentSHA256 && backupContentDigest(stage, verified) !== expected.contentSHA256) ||
    actual.materialsSHA256 !== expected.materialsSHA256 ||
    JSON.stringify(actual.missingMaterialIDs) !== JSON.stringify(expected.missingMaterialIDs)
  )
    throw new Error('升级备份的索引或资料已变化，可能有文件缺失或损坏，未还原');
  const missing = new Set(actual.missingMaterialIDs);
  if (missing.size) {
    for (const m of state.materials) if (missing.has(m.id)) m.isMissing = true;
    await atomicWrite(stage, 'library.json', JSON.stringify(state, null, 2) + '\n');
  }
}
