import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { decodeLibrary, type LibraryState } from '../../../shared/model.ts';
import type { BackupPreview, BackupResult, LibraryEntry } from '../../../shared/api.ts';
import { component, exists, identity, safeExternal, safePath } from '../filesystem/paths.ts';
import { copyVerifiedLibrary } from '../update/data-upgrade.ts';
import { atomicWrite, digest, digestFile } from './atomic.ts';
import { validateBackupChat } from './backup-restore.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';
import { copyLibrary, type Repository } from './repository.ts';
import type { SettingsService } from './settings.ts';
import { backupContentDigest, inspectRestoreSource, type RestoreSource } from './upgrade-backup.ts';

const historyName = 'library-backup-dates.json';
const historySchema = z.record(z.string().uuid(), z.string().datetime());

export async function backupHistory(profile: string) {
  const file = await safePath(profile, historyName, true);
  return (await exists(file))
    ? historySchema.parse(JSON.parse(await fs.readFile(file, 'utf8')))
    : {};
}

// Only opaque catalog IDs and completion dates are persisted. Losing a receipt must never
// invalidate a completed, user-selected external copy.
export async function recordBackups(profile: string, ids: string[]) {
  if (!ids.length) return;
  const dates: Record<string, string> = await backupHistory(profile);
  const completed = new Date().toISOString();
  for (const id of ids) dates[id] = completed;
  await atomicWrite(profile, historyName, JSON.stringify(dates));
}

export function backupName(name: string, now = new Date()) {
  const digits = (n: number) => String(n).padStart(2, '0');
  const date = [now.getFullYear(), digits(now.getMonth() + 1), digits(now.getDate())].join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(digits).join('');
  return 'Teachshell-' + component(name, 88) + '-' + date + '-' + time;
}

function excluded(state: LibraryState) {
  return {
    external: state.materials.filter((m) => !m.isManaged).length,
    mounts: state.courses.filter((c) => !!c.homeworkFolder).length,
  };
}

async function assertSettled(root: string) {
  await assertNativeLibrarySettled(root);
  for (const name of ['.desktop-transaction.json', '.desktop-restore.json'])
    if (await exists(await safePath(root, name, true)))
      throw new Error('资料库有未完成事务，请先打开该库恢复');
}

// Never call Repository.open on an inactive library: that could migrate its files or write
// a refreshed index. Hold only the normal writer lease while reading the original bytes.
async function withIdleLease<T>(root: string, work: () => Promise<T>): Promise<T> {
  const lockfilePath = await safePath(root, '.desktop-writer.lock', true);
  let compromised = false;
  const release = await lockfile.lock(root, {
    realpath: false,
    lockfilePath,
    stale: 15000,
    retries: 0,
    onCompromised: () => {
      compromised = true;
    },
  });
  try {
    const value = await work();
    if (compromised) throw new Error('备份期间写入锁失效，请重试');
    return value;
  } finally {
    if (!compromised) await release();
  }
}

function backupError(reason: unknown) {
  switch ((reason as NodeJS.ErrnoException)?.code) {
    case 'ELOCKED':
      return '资料库正被其他进程使用，请关闭后重试';
    case 'ENOSPC':
      return '备份磁盘剩余空间不足';
    case 'EROFS':
    case 'EPERM':
    case 'EACCES':
      return '磁盘只读或权限不足，请检查资料库和备份目录';
    case 'ENOENT':
      return '资料库或备份位置不可用，请连接原磁盘后重试';
    default:
      return reason instanceof Error ? reason.message : String(reason);
  }
}

async function backupOne(
  entry: LibraryEntry,
  repo: Repository,
  settings: SettingsService,
  parent: string,
  check: () => void,
) {
  const root = await settings.resolveLibraryPath(entry.id);
  const destination = await settings.validateLibraryPath(
    path.join(parent, backupName(entry.name) + '-' + randomUUID().slice(0, 8)),
    true,
  );
  check();
  await fs.mkdir(destination, { mode: 0o700 });
  const created = identity(await fs.lstat(destination));
  try {
    const capture = async () => {
      await assertSettled(root);
      const result = await copyVerifiedLibrary(root, destination);
      await assertSettled(root);
      if ((await digestFile(result.index)) !== result.beforeIndex)
        throw new Error('备份期间资料索引已变化，请重试');
      return result;
    };
    const { copy, verified, integrity, state } =
      root === repo.root ? await capture() : await withIdleLease(root, capture);
    await validateBackupChat(copy);
    check();
    const details = excluded(state);
    await atomicWrite(
      destination,
      'backup.json',
      JSON.stringify(
        {
          format: 2,
          complete: true,
          createdAt: new Date().toISOString(),
          name: entry.name,
          kind: entry.kind,
          externalFiles: 'referenced-in-place',
          integrity: { ...integrity, contentSHA256: backupContentDigest(copy, verified) },
        },
        null,
        2,
      ) + '\n',
    );
    return { path: destination, ...details, missing: integrity.missingMaterialIDs.length };
  } catch (error) {
    const current = await fs.lstat(destination).catch(() => undefined);
    if (current?.isDirectory() && identity(current) === created)
      await fs.rm(destination, { recursive: true, force: true });
    throw error;
  }
}

export async function backupLibraries(
  ids: string[],
  destination: string,
  repo: Repository,
  settings: SettingsService,
  check: () => void,
): Promise<BackupResult[]> {
  const records = await settings.listLibraries(repo.root);
  const chosen = new Set(ids);
  const entries = records.filter((entry) => chosen.has(entry.id));
  if (entries.length !== ids.length || !entries.length)
    throw new Error('资料库列表已变化，请重新选择');
  const parent = await fs.realpath(await safeExternal(destination));
  if (!(await fs.lstat(parent)).isDirectory()) throw new Error('请选择备份文件夹');
  // The same queue drains before switching or quitting. Fail each unavailable source separately.
  return repo.withWorkspace(async () => {
    const results: BackupResult[] = [];
    for (const entry of entries) {
      check();
      const { id, name } = entry;
      try {
        const copied = await backupOne(entry, repo, settings, parent, check);
        results.push({ id, name, ...copied });
      } catch (error) {
        results.push({ id, name, error: backupError(error) });
      }
    }
    return results;
  });
}

const labelSchema = z.object({
  kind: z.enum(['general', 'semester']).optional(),
  name: z
    .string()
    .max(60)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .optional(),
  createdAt: z.string().datetime().optional(),
});

export async function previewBackup(input: string) {
  const root = await fs.realpath(await safeExternal(input));
  const wrapper = !(await exists(path.join(root, 'library.json')));
  if (wrapper && !(await exists(path.join(root, 'backup.json'))))
    throw new Error('请选择单个备份文件夹，目录内应包含 backup.json 或 library.json');
  const source = await inspectRestoreSource(wrapper ? path.join(root, 'Library') : root);
  await assertSettled(source.path);
  const index = await fs.readFile(await safePath(source.path, 'library.json', true));
  source.indexSHA256 = digest(index);
  if (source.integrity && source.integrity.indexSHA256 !== source.indexSHA256)
    throw new Error('备份索引已损坏，未还原');
  const state = decodeLibrary(JSON.parse(index.toString('utf8')));
  let label: z.infer<typeof labelSchema> = {};
  if (source.manifestSHA256) {
    const file = await safePath(path.dirname(source.path), 'backup.json', true);
    const bytes = await fs.readFile(file);
    if (digest(bytes) !== source.manifestSHA256) throw new Error('备份清单已变化，请重新预览');
    label = labelSchema.safeParse(JSON.parse(bytes.toString('utf8'))).data ?? {};
  }
  const preview: BackupPreview = {
    token: randomUUID(),
    path: source.path,
    name: label.name ?? path.basename(root),
    kind: label.kind ?? 'general',
    createdAt: label.createdAt,
    courses: state.courses.length,
    materials: state.materials.length,
    tasks: state.tasks.length,
    missing:
      source.integrity?.missingMaterialIDs.length ??
      state.materials.filter((m) => m.isManaged && m.isMissing).length,
    ...excluded(state),
  };
  return { source, preview };
}

// The catalog reserves the directory identity (not just the path). Keep the reserved
// directory itself and populate it only after the entire private copy has verified.
export async function prepareLibraryCopy(
  source: RestoreSource,
  root: string,
  settings: SettingsService,
  check: () => void,
) {
  await settings.validateLibraryPath(root);
  if ((await fs.readdir(root)).length) throw new Error('新资料库目录不是空目录');
  const stage = path.join(root, '.restore-' + randomUUID());
  const placed: string[] = [];
  try {
    await copyLibrary(source, stage);
    await validateBackupChat(stage);
    await settings.validateLibraryPath(root);
    check();
    const files = (await fs.readdir(stage)).filter((name) => name !== 'library.json');
    for (const name of [...files, 'library.json']) {
      const file = await safePath(root, name, true);
      if (await exists(file)) throw new Error('新资料库出现同名文件，未覆盖');
      await fs.rename(path.join(stage, name), file);
      placed.push(name);
    }
    await fs.rmdir(stage);
  } catch (error) {
    await settings.validateLibraryPath(root);
    for (const name of placed.reverse()) {
      const target = await safePath(stage, name, true);
      if (await exists(target)) throw new Error('暂存目录已变化，已保留新副本');
      await fs.rename(await safePath(root, name, true), target);
    }
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
}
