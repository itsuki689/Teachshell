import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { decodeLibrary } from '../../../shared/model.ts';
import { exists, safeExternal, safePath } from '../filesystem/paths.ts';
import { atomicWrite, digest, digestFile } from './atomic.ts';
import { assertNativeLibrarySettled } from './native-transactions.ts';
import {
  assertNotPendingBackup,
  inspectRestoreSource,
  prepareUpgradeRestore,
  type RestoreSource,
} from './upgrade-backup.ts';

export const desktopMarker = '.teachshelf-electron.json';

/** Copies all managed/orphan files and history. The source is never opened for writing. */
export async function copyLibrary(
  source: string | RestoreSource,
  destination: string,
  owned = false,
): Promise<void> {
  const from = await fs.realpath(typeof source === 'string' ? source : source.path);
  const confirmed = typeof source === 'string' ? undefined : source;
  let to = await safeExternal(path.resolve(destination), true);
  // Resolve existing ancestors before checking containment: filesystem casing
  // must not turn an apparently external destination into part of the source.
  let ancestor = to;
  while (!(await exists(ancestor))) ancestor = path.dirname(ancestor);
  to = path.join(await fs.realpath(ancestor), path.relative(ancestor, to));
  if (to === from || to.startsWith(from + path.sep) || from.startsWith(to + path.sep))
    throw new Error('目标必须在原资料库之外');
  if (await exists(to)) {
    if ((await fs.readdir(to)).length) throw new Error('目标目录必须为空');
  }
  const assertSourceSettled = async () => {
    if (!confirmed && !owned) await assertNotPendingBackup(from);
    await assertNativeLibrarySettled(from);
    for (const name of ['.desktop-transaction.json', '.desktop-restore.json'])
      if (await exists(await safePath(from, name, true)))
        throw new Error('原库有未完成事务，请先用原版打开恢复');
    if (confirmed) {
      const current = await inspectRestoreSource(from);
      if (current.path !== confirmed.path || current.manifestSHA256 !== confirmed.manifestSHA256)
        throw new Error('升级备份已变化，请重新确认');
      return current.integrity;
    }
  };
  const integrity = await assertSourceSettled();
  const verified = integrity ? new Map<string, string>() : undefined;
  await fs.mkdir(to, { recursive: true });
  const before = await fs.readFile(await safePath(from, 'library.json', true), 'utf8');
  if (confirmed?.indexSHA256 && digest(before) !== confirmed.indexSHA256)
    throw new Error('备份索引已变化，请重新预览');
  const state = decodeLibrary(JSON.parse(before));
  const stage = path.join(path.dirname(to), '.teachshelf-import-' + randomUUID());
  await fs.mkdir(stage, { mode: 0o700 });
  try {
    const copy = async (src: string, dst: string) => {
      const st = await fs.lstat(src);
      if (st.isSymbolicLink()) throw new Error('资料库包含符号链接：' + src);
      if (st.isDirectory()) {
        await fs.mkdir(dst);
        for (const child of await fs.readdir(src))
          await copy(path.join(src, child), path.join(dst, child));
      } else if (st.isFile()) {
        await fs.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
        const after = await fs.stat(src);
        const hash = await digestFile(dst);
        if (
          st.size !== after.size ||
          st.mtimeMs !== after.mtimeMs ||
          (await digestFile(src)) !== hash
        )
          throw new Error('复制时原文件发生变化，请关闭原版再试');
        verified?.set(dst, hash);
      } else throw new Error('不支持特殊文件：' + src);
    };
    for (const name of await fs.readdir(from)) {
      if (
        name === '.teachshelf.lock' ||
        name === '.desktop-writer.lock' ||
        [
          '.desktop-observations.json',
          '.desktop-removed.json',
          '.desktop-transaction.json',
        ].includes(name) ||
        name.startsWith('.index-') ||
        name.startsWith('.backup-') ||
        /^\.desktop-copy-[0-9a-f-]+$/.test(name) ||
        /^\.desktop-[0-9a-f-]+\.tmp$/.test(name)
      )
        continue;
      await copy(path.join(from, name), path.join(stage, name));
    }
    await assertSourceSettled();
    if ((await fs.readFile(path.join(from, 'library.json'), 'utf8')) !== before)
      throw new Error('复制期间原索引已变化，请关闭原版再试');
    if (integrity && verified) await prepareUpgradeRestore(stage, verified, integrity);
    else {
      for (const m of state.materials)
        if (m.isManaged && !m.isMissing && !(await exists(await safePath(stage, m.storedPath))))
          throw new Error('原索引引用文件缺失：' + m.originalName);
    }
    await atomicWrite(
      stage,
      desktopMarker,
      JSON.stringify({ version: 1, importedAt: new Date().toISOString(), source: from }),
    );
    await assertSourceSettled();
    await fs.rmdir(to);
    await fs.rename(stage, to);
  } catch (e) {
    await fs.rm(stage, { recursive: true, force: true });
    throw e;
  }
}
