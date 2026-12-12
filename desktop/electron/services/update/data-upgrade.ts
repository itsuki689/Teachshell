import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { atomicWrite, digest, digestFile, flushPrivateCopy } from '../storage/atomic.ts';
import { missingManagedIDs, pendingManifest, upgradeIntegrity } from '../storage/upgrade-backup.ts';
import { resolvePortablePath, storePortablePath } from '../storage/portable.ts';
import { exists, safePath, safeExternal } from '../filesystem/paths.ts';
import { compareVersions } from './releases.ts';
import type { DataUpgradeStatus } from '../../../shared/update.ts';

const record = z
  .object({
    version: z.string(),
    previousVersion: z.string().optional(),
    libraryPath: z.string(),
    state: z.enum(['new', 'reused', 'upgraded']),
    backupPath: z.string().optional(),
    completedAt: z.string(),
  })
  .strict();
const ledgerSchema = z
  .object({ format: z.literal(1), libraries: z.record(z.string(), record) })
  .strict();
const ledgerName = 'data-upgrades.json';
const transient = (name: string) =>
  ['.desktop-writer.lock', '.teachshelf.lock'].includes(name) ||
  /^\.desktop-[0-9a-f-]+\.tmp$/.test(name);

/** Inspect before Repository.open can create a directory or an empty index. */
export async function startupLibraryPath(userData: string, configured?: string): Promise<string> {
  if (configured !== undefined && (!path.isAbsolute(configured) || configured.includes('\0')))
    throw new Error('旧版资料库路径无效；未创建或替换任何资料库');
  const root = configured ?? path.join(userData, 'Library');
  if (!(await exists(root))) {
    if (configured)
      throw new Error(
        `旧版资料库暂不可用：${root}。请连接原磁盘，或重新选择已有资料库；不会创建空库替代。`,
      );
    return root;
  }
  if (!(await fs.stat(root)).isDirectory()) throw new Error('资料库路径不是目录');
  const resolved = await fs.realpath(root);
  if (!(await exists(await safePath(resolved, 'library.json', true)))) {
    if (configured || (await fs.readdir(resolved)).length)
      throw new Error(
        `资料库索引缺失：${root}。原文件保留，请先恢复 library.json；不会创建空库替代。`,
      );
  }
  return root;
}

/** Copy raw bytes before schema migration. No symlink traversal, overwrite, or external mount copy. */
async function copyTree(
  source: string,
  target: string,
  skipTransient = false,
  verified?: Map<string, string>,
): Promise<void> {
  const before = await fs.lstat(source);
  if (before.isSymbolicLink()) throw new Error('升级备份不支持符号链接：' + source);
  if (before.isDirectory()) {
    await fs.mkdir(target, { mode: 0o700 });
    const names = (await fs.readdir(source)).filter((n) => !skipTransient || !transient(n)).sort();
    for (const name of names)
      await copyTree(path.join(source, name), path.join(target, name), false, verified);
    const after = (await fs.readdir(source)).filter((n) => !skipTransient || !transient(n)).sort();
    const directory = await fs.lstat(source);
    if (
      !directory.isDirectory() ||
      directory.dev !== before.dev ||
      directory.ino !== before.ino ||
      JSON.stringify(names) !== JSON.stringify(after)
    )
      throw new Error('备份期间目录发生变化，请重试');
  } else if (before.isFile()) {
    await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
    await flushPrivateCopy(target);
    const after = await fs.lstat(source);
    const hash = await digestFile(target);
    if (
      !after.isFile() ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      (await digestFile(source)) !== hash
    )
      throw new Error('备份期间文件发生变化，请重试：' + source);
    verified?.set(target, hash);
  } else throw new Error('升级备份不支持特殊文件：' + source);
}

// Both upgrade and multi-library backups write the same restore-compatible snapshot.
export async function copyVerifiedLibrary(from: string, destination: string) {
  const index = await safePath(from, 'library.json', true);
  const before = await fs.readFile(index);
  const beforeIndex = digest(before);
  const missing = await missingManagedIDs(from, before);
  // Reserve the manifest before copying the first file. A process death
  // must not turn a half-copied Library into an unverified legacy backup.
  await atomicWrite(destination, 'backup.json', pendingManifest);
  const copy = path.join(destination, 'Library');
  const verified = new Map<string, string>();
  await copyTree(from, copy, true, verified);
  const { integrity, state } = await upgradeIntegrity(copy, verified);
  if (
    integrity.indexSHA256 !== beforeIndex ||
    JSON.stringify(integrity.missingMaterialIDs) !== JSON.stringify(missing)
  )
    throw new Error('备份期间资料索引或缺失文件发生变化，请重试');
  return { index, beforeIndex, copy, verified, state, integrity };
}

export class DataUpgradeService {
  private status?: DataUpgradeStatus;
  private readonly userData: string;
  private readonly version: string;
  private readonly portableRoot?: string;
  constructor(userData: string, version: string, portableRoot?: string) {
    this.userData = userData;
    this.version = version;
    this.portableRoot = portableRoot;
    compareVersions(version, version);
  }
  view() {
    return this.status ? { ...this.status } : undefined;
  }
  private key(root: string) {
    return digest(storePortablePath(root, this.portableRoot));
  }
  async preflight(root: string): Promise<void> {
    if (!(await exists(root))) return;
    const resolved = await fs.realpath(root);
    const previous = (await this.ledger()).libraries[this.key(resolved)];
    if (previous && compareVersions(previous.version, this.version) > 0)
      throw new Error(
        `此资料库已由 ${previous.version} 使用，请安装相同或更新版本；旧程序不会写入资料库。`,
      );
  }
  private async ledger() {
    const file = await safePath(this.userData, ledgerName, true);
    if (!(await exists(file)))
      return { format: 1 as const, libraries: {} as Record<string, DataUpgradeStatus> };
    if ((await fs.stat(file)).size > 1_000_000) throw new Error('升级记录过大，原记录保留');
    try {
      const value = ledgerSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
      for (const entry of Object.values(value.libraries)) {
        compareVersions(entry.version, this.version);
        entry.libraryPath = resolvePortablePath(entry.libraryPath, this.portableRoot);
        if (entry.backupPath)
          entry.backupPath = resolvePortablePath(entry.backupPath, this.portableRoot);
      }
      return value;
    } catch {
      throw new Error('升级记录无法读取，原文件保留；请恢复 data-upgrades.json 后重试');
    }
  }
  /** Invoked while the repository owns its writer lock and before any migration. */
  async prepare(root: string, existing: boolean): Promise<void> {
    const ledger = await this.ledger(),
      previous = ledger.libraries[this.key(root)];
    if (previous && compareVersions(previous.version, this.version) > 0)
      throw new Error(
        `此资料库已由 ${previous.version} 使用，请安装相同或更新版本；旧程序不会写入资料库。`,
      );
    const status: DataUpgradeStatus = {
      version: this.version,
      previousVersion: previous?.version,
      libraryPath: root,
      state: existing ? 'reused' : 'new',
      completedAt: new Date().toISOString(),
      backupPath: previous?.backupPath,
    };
    if (existing && previous?.version !== this.version) {
      status.backupPath = await this.backup(root, previous?.version);
      status.state = 'upgraded';
    }
    this.status = status;
  }
  /** Mark successful only after the repository has finished opening. */
  async complete(): Promise<void> {
    if (!this.status) throw new Error('尚未完成资料库升级检查');
    const ledger = await this.ledger();
    ledger.libraries[this.key(this.status.libraryPath)] = { ...this.status };
    for (const entry of Object.values(ledger.libraries)) {
      entry.libraryPath = storePortablePath(entry.libraryPath, this.portableRoot);
      if (entry.backupPath)
        entry.backupPath = storePortablePath(entry.backupPath, this.portableRoot);
    }
    await atomicWrite(this.userData, ledgerName, JSON.stringify(ledger, null, 2) + '\n', true);
  }
  async backup(
    root: string,
    previousVersion?: string,
    targetVersion = this.version,
  ): Promise<string> {
    const from = await fs.realpath(root);
    const base = await safePath(this.userData, 'UpgradeBackups', true);
    // Resolve ancestors (including case on Windows/macOS) before containment checks.
    const resolvedBase = path.join(await fs.realpath(this.userData), 'UpgradeBackups');
    const relative = path.relative(from, resolvedBase);
    if (
      !relative ||
      (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
    )
      throw new Error(
        '资料库包含应用数据目录，无法在库内创建升级备份。请先将资料库复制到独立目录。',
      );
    await safeExternal(from);
    await fs.mkdir(base, { recursive: true, mode: 0o700 });
    const destination = path.join(
      resolvedBase,
      new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID(),
    );
    await fs.mkdir(destination, { mode: 0o700 });
    try {
      const { index, beforeIndex, integrity } = await copyVerifiedLibrary(from, destination);
      const config = path.join(destination, 'Settings');
      await fs.mkdir(config, { mode: 0o700 });
      for (const name of [
        'desktop-settings.json',
        'desktop-settings.json.bak',
        'WebsitePreferences',
        ledgerName,
      ]) {
        const source = await safePath(this.userData, name, true);
        if (await exists(source)) await copyTree(source, path.join(config, name));
      }
      if ((await digestFile(index)) !== beforeIndex)
        throw new Error('备份期间资料索引已变化，请重试');
      await atomicWrite(
        destination,
        'backup.json',
        JSON.stringify(
          {
            format: 2,
            complete: true,
            integrity,
            libraryPath: from,
            previousVersion,
            targetVersion,
            createdAt: new Date().toISOString(),
            externalFiles: 'referenced-in-place',
          },
          null,
          2,
        ) + '\n',
      );
      return destination;
    } catch (error) {
      // Only this invocation's new incomplete copy is removed. Source bytes are untouched.
      await fs.rm(destination, { recursive: true, force: true });
      throw new Error('升级备份失败，未继续升级：' + String(error), { cause: error });
    }
  }
}
