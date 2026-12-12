import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite, digest, digestFile, flushPrivateCopy } from './atomic.ts';
import { exists, identity, safeExternal, safePath } from '../filesystem/paths.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';
import { decodeLibrary } from '../../../shared/model.ts';
import { ChatService } from '../ai/chat.ts';

const journalName = '.desktop-restore.json';
const names = [
  'files',
  'HomeworkFiles',
  '.desktop-chat.json',
  '.desktop-observations.json',
  '.desktop-removed.json',
  'library.json.bak',
] as const;
type Entry = { name: (typeof names)[number]; old?: string; next?: string };
type Journal = {
  version: 1;
  id: string;
  stage: string;
  archive: string;
  stageIdentity: string;
  archiveIdentity: string;
  before: string;
  after: string;
  oldIndex: string;
  newIndex: string;
  backupHistory?: string;
  entries: Entry[];
  phase: 'prepared' | 'committed' | 'rolledBack';
};
/** Test-only process-death signal; production callers never construct it. */
export class RestoreInterruption extends Error {}
export type RestoreOptions = {
  prepare: (source: string, stage: string) => Promise<void>;
  guard?: () => void | Promise<void>;
  fault?: (point: string) => void;
};
async function itemIdentity(root: string, relative: string) {
  const file = await safePath(root, relative, true);
  if (!(await exists(file))) return undefined;
  // NTFS name tunneling can replace birthtime when a staged sidecar takes the
  // old file's name. The volume and full-width file ID survive that rename.
  // https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/fltkernel/nf-fltkernel-fltgettunneledname
  if (process.platform === 'win32') {
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('恢复目录含特殊文件');
    return `win32:${stat.dev}:${stat.ino}`;
  }
  const stat = await fs.lstat(file);
  if (!stat.isFile() && !stat.isDirectory()) throw new Error('恢复目录含特殊文件');
  return identity(stat);
}
async function checkTree(file: string): Promise<void> {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink()) throw new Error('恢复目录不允许符号链接');
  if (stat.isDirectory())
    for (const name of await fs.readdir(file)) await checkTree(path.join(file, name));
  else if (!stat.isFile()) throw new Error('恢复目录含特殊文件');
}
async function syncDirectory(directory: string) {
  if (process.platform === 'win32') return;
  const handle = await fs.open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function flushTree(file: string): Promise<void> {
  const stat = await fs.lstat(file);
  if (stat.isDirectory()) {
    for (const name of await fs.readdir(file)) await flushTree(path.join(file, name));
    await syncDirectory(file);
  } else {
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('恢复暂存文件不安全');
    await flushPrivateCopy(file);
  }
}
async function move(root: string, from: string, to: string) {
  const source = await safePath(root, from, true),
    target = await safePath(root, to, true);
  if (await exists(target)) throw new Error('恢复路径已被占用，原文件保留：' + to);
  await fs.rename(source, target);
  await syncDirectory(path.dirname(source));
  await syncDirectory(path.dirname(target));
}
async function validateMaterials(root: string, index: string, base: (name: string) => string) {
  const state = decodeLibrary(
    JSON.parse(await fs.readFile(await safePath(root, index, true), 'utf8')),
  );
  for (const material of state.materials)
    if (material.isManaged && !material.isMissing) {
      const parts = material.storedPath.split('/');
      if (parts[0] !== 'files') throw new Error('恢复资料路径无效');
      const file = await safePath(root, base(parts[0]) + '/' + parts.slice(1).join('/'), true);
      if (!(await fs.lstat(file)).isFile())
        throw new Error('备份资料文件缺失：' + material.originalName);
    }
}
function validJournal(raw: unknown): Journal {
  const j = raw as Journal;
  if (
    !j ||
    j.version !== 1 ||
    !/^[0-9a-f-]{36}$/.test(j.id) ||
    j.stage !== '.desktop-restore-' + j.id ||
    j.archive !== 'History/Restore-' + j.id ||
    !['prepared', 'committed', 'rolledBack'].includes(j.phase) ||
    ![j.before, j.after].every((x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)) ||
    ![j.stageIdentity, j.archiveIdentity, j.oldIndex, j.newIndex].every(
      (x) => typeof x === 'string' && x.length > 0,
    ) ||
    j.oldIndex === j.newIndex ||
    !Array.isArray(j.entries) ||
    j.entries.length !== names.length ||
    j.entries.some(
      (e, i) =>
        !e ||
        e.name !== names[i] ||
        (e.old !== undefined && e.old === e.next) ||
        [e.old, e.next].some((x) => x !== undefined && (typeof x !== 'string' || !x)),
    ) ||
    (j.backupHistory !== undefined && typeof j.backupHistory !== 'string')
  )
    throw new Error('备份恢复日志无效，已保留现场');
  return j;
}
/** Resolve a crash using the index inode+digest, before moving or removing anything. */
export async function recoverBackupRestore(root: string): Promise<void> {
  const journal = await safePath(root, journalName, true);
  if (!(await exists(journal))) return;
  await assertNativeLibrarySettled(root);
  if (await exists(await safePath(root, '.desktop-transaction.json', true)))
    throw new Error('恢复日志与文件事务重叠，已保留现场');
  const j = validJournal(JSON.parse(await fs.readFile(journal, 'utf8')));
  const index = await safePath(root, 'library.json', true);
  const currentIdentity = await itemIdentity(root, 'library.json'),
    currentHash = await digestFile(index);
  const committed = currentIdentity === j.newIndex && currentHash === j.after;
  if (
    !(committed || (currentIdentity === j.oldIndex && currentHash === j.before)) ||
    (committed && j.phase === 'rolledBack') ||
    (!committed && j.phase === 'committed')
  )
    throw new Error('索引与恢复日志不一致，已保留现场');
  const stageIdentity = await itemIdentity(root, j.stage);
  if (stageIdentity !== j.stageIdentity && !(stageIdentity === undefined && j.phase !== 'prepared'))
    throw new Error('恢复暂存目录身份不匹配');
  const archiveIdentity = await itemIdentity(root, j.archive),
    prepared = j.stage + '/Previous';
  const preparedIdentity = stageIdentity ? await itemIdentity(root, prepared) : undefined;
  if (
    (archiveIdentity && archiveIdentity !== j.archiveIdentity) ||
    (preparedIdentity && preparedIdentity !== j.archiveIdentity) ||
    (archiveIdentity && preparedIdentity)
  )
    throw new Error('恢复历史目录身份不匹配');
  const archive = preparedIdentity ? prepared : j.archive;
  if (!archiveIdentity && !preparedIdentity && j.phase !== 'rolledBack')
    throw new Error('恢复历史副本缺失');
  if (stageIdentity) await checkTree(await safePath(root, j.stage, true));
  if (archiveIdentity) await checkTree(await safePath(root, j.archive, true));
  if (
    j.phase !== 'rolledBack' &&
    (await digestFile(await safePath(root, archive + '/library.json', true))) !== j.before
  )
    throw new Error('恢复前索引副本损坏');
  // Preflight every placement before rollback can alter any directory.
  for (const e of j.entries) {
    const live = await itemIdentity(root, e.name),
      old = await itemIdentity(root, archive + '/' + e.name);
    const next = stageIdentity ? await itemIdentity(root, j.stage + '/' + e.name) : undefined;
    if (committed) {
      if (live !== e.next || old !== e.old || next !== undefined)
        throw new Error('已恢复目录不完整：' + e.name);
    } else if (j.phase === 'rolledBack') {
      if (live !== e.old || old !== undefined) throw new Error('回滚目录不完整：' + e.name);
    } else if (
      (live !== undefined && live !== e.old && live !== e.next) ||
      (old !== undefined && old !== e.old) ||
      (next !== undefined && next !== e.next) ||
      (e.old ? [live, old].filter((x) => x === e.old).length !== 1 : old !== undefined) ||
      (e.next ? [live, next].filter((x) => x === e.next).length !== 1 : next !== undefined)
    )
      throw new Error('恢复目录缺失或被替换：' + e.name);
    if (live) await checkTree(await safePath(root, e.name, true));
  }
  if (committed) {
    if ((await itemIdentity(root, archive + '/BackupHistory')) !== j.backupHistory)
      throw new Error('备份中的历史副本缺失');
    await validateMaterials(root, 'library.json', (name) => name);
    await validateMaterials(root, archive + '/library.json', (name) => archive + '/' + name);
  } else if (j.phase === 'prepared') {
    if (
      (await itemIdentity(root, j.stage + '/library.json')) !== j.newIndex ||
      (await digestFile(await safePath(root, j.stage + '/library.json', true))) !== j.after
    )
      throw new Error('暂存索引缺失或损坏');
    const placement = async (name: string, which: 'old' | 'next') => {
      const e = j.entries.find((e) => e.name === name)!;
      return (await itemIdentity(root, name)) === e[which]
        ? name
        : (which === 'old' ? archive : j.stage) + '/' + name;
    };
    const oldFiles = await placement('files', 'old'),
      nextFiles = await placement('files', 'next');
    await validateMaterials(root, 'library.json', () => oldFiles);
    await validateMaterials(root, j.stage + '/library.json', () => nextFiles);
    const savedHistory = await itemIdentity(root, archive + '/BackupHistory');
    const stagedHistory = await itemIdentity(root, j.stage + '/History');
    if (
      [savedHistory, stagedHistory].filter(Boolean).length !== (j.backupHistory ? 1 : 0) ||
      (savedHistory && savedHistory !== j.backupHistory) ||
      (stagedHistory && stagedHistory !== j.backupHistory)
    )
      throw new Error('备份历史目录缺失或被替换');
    for (const e of [...j.entries].reverse()) {
      if (e.next && (await itemIdentity(root, e.name)) === e.next)
        await move(root, e.name, j.stage + '/' + e.name);
      if (e.old && (await itemIdentity(root, e.name)) !== e.old)
        await move(root, archive + '/' + e.name, e.name);
    }
  }
  j.phase = committed ? 'committed' : 'rolledBack';
  await atomicWrite(root, journalName, JSON.stringify(j));
  if (stageIdentity) await fs.rm(await safePath(root, j.stage, true), { recursive: true });
  if (!committed && archiveIdentity)
    await fs.rm(await safePath(root, j.archive, true), { recursive: true });
  await fs.unlink(journal);
  await syncDirectory(root);
}

export async function validateBackupChat(root: string) {
  // Reuse the production history validator; no model request or tool is executed.
  await new ChatService({
    root,
    config: () => ({ baseURL: '', model: '', apiKey: '' }),
    tools: {
      definitions: [],
      execute: () => {
        throw new Error('恢复校验不执行工具');
      },
    },
    onEvent: () => {},
  }).history();
}

export async function restoreBackupTransaction(
  root: string,
  source: string,
  options: RestoreOptions,
) {
  await recoverBackupRestore(root);
  const from = await safeExternal(source);
  const actual = await fs.realpath(from);
  if (actual === root || actual.startsWith(root + path.sep) || root.startsWith(actual + path.sep))
    throw new Error('请选择当前资料库以外的备份');
  await assertNativeLibrarySettled(actual);
  if (await exists(path.join(actual, journalName))) throw new Error('备份有未完成的恢复事务');
  const id = randomUUID(),
    stage = '.desktop-restore-' + id,
    archive = 'History/Restore-' + id;
  let published = false;
  let installed: Journal | undefined;
  try {
    await options.prepare(actual, path.join(root, stage));
    await validateBackupChat(path.join(root, stage));
    await checkTree(path.join(root, stage));
    // Unknown business sidecars are retained with the backup's own History.
    // They must neither overwrite unrelated live metadata nor be discarded.
    const extra = (await fs.readdir(path.join(root, stage))).filter(
      (name) => ![...names, 'library.json', 'History'].includes(name),
    );
    if (extra.length) {
      const metadata = stage + '/History/BackupMetadata-' + id;
      await fs.mkdir(await safePath(root, metadata, true), { recursive: true });
      for (const name of extra) await move(root, stage + '/' + name, metadata + '/' + name);
    }
    await validateMaterials(root, stage + '/library.json', (name) => stage + '/' + name);
    await options.guard?.();
    const before = await fs.readFile(await safePath(root, 'library.json', true));
    await fs.mkdir(await safePath(root, stage + '/Previous', true));
    await fs.copyFile(
      path.join(root, 'library.json'),
      path.join(root, stage, 'Previous/library.json'),
      fs.constants.COPYFILE_EXCL,
    );
    await fs.copyFile(
      await safePath(root, '.teachshelf-electron.json', true),
      path.join(root, stage, 'Previous/.teachshelf-electron.json'),
      fs.constants.COPYFILE_EXCL,
    );
    const entries: Entry[] = [];
    for (const name of names) {
      const old = await itemIdentity(root, name),
        next = await itemIdentity(root, stage + '/' + name);
      if (old) await checkTree(await safePath(root, name, true));
      entries.push({ name, old, next });
    }
    await safePath(root, archive, true);
    await flushTree(path.join(root, stage));
    const j: Journal = {
      version: 1,
      id,
      stage,
      archive,
      phase: 'prepared',
      entries,
      stageIdentity: (await itemIdentity(root, stage))!,
      archiveIdentity: (await itemIdentity(root, stage + '/Previous'))!,
      before: digest(before),
      after: await digestFile(path.join(root, stage, 'library.json')),
      oldIndex: (await itemIdentity(root, 'library.json'))!,
      newIndex: (await itemIdentity(root, stage + '/library.json'))!,
      backupHistory: await itemIdentity(root, stage + '/History'),
    };
    await atomicWrite(root, journalName, JSON.stringify(j));
    published = true;
    options.fault?.('prepared');
    await fs.mkdir(await safePath(root, 'History', true), { recursive: true });
    await move(root, stage + '/Previous', archive);
    for (const e of entries)
      if (e.old) {
        await move(root, e.name, archive + '/' + e.name);
        options.fault?.('old:' + e.name);
      }
    for (const e of entries)
      if (e.next) {
        await move(root, stage + '/' + e.name, e.name);
        options.fault?.('new:' + e.name);
      }
    if (j.backupHistory) await move(root, stage + '/History', archive + '/BackupHistory');
    await options.guard?.();
    if (digest(await fs.readFile(path.join(root, 'library.json'))) !== j.before)
      throw new Error('恢复期间索引发生变化，已保留现场');
    await fs.rename(
      await safePath(root, stage + '/library.json', true),
      await safePath(root, 'library.json', true),
    );
    await syncDirectory(root);
    installed = j;
    options.fault?.('index');
    await recoverBackupRestore(root);
    return archive;
  } catch (error) {
    if (error instanceof RestoreInterruption) throw error;
    const journal = await safePath(root, journalName, true);
    if (await exists(journal)) {
      // atomicWrite can fail *after* the journal rename, for example while
      // syncing the directory. Its recovery stage must survive the error.
      if (!published) throw error;
      const index = await digestFile(path.join(root, 'library.json'));
      const j = validJournal(JSON.parse(await fs.readFile(journal, 'utf8')));
      const committed =
        index === j.after && (await itemIdentity(root, 'library.json')) === j.newIndex;
      await recoverBackupRestore(root);
      if (committed) return archive;
    } else if (installed) {
      // Final cleanup may have removed its journal before reporting a sync
      // error. The index was already installed and flushed. Rebind the live
      // repository to it instead of leaving the old workspace writable.
      if (
        (await itemIdentity(root, 'library.json')) === installed.newIndex &&
        (await digestFile(path.join(root, 'library.json'))) === installed.after
      )
        return archive;
    } else if (!published && (await exists(path.join(root, stage))))
      await fs.rm(path.join(root, stage), { recursive: true });
    throw error;
  }
}
