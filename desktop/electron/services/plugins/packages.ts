import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { validatePluginManifest } from '../../../plugin-sdk/index.ts';
import type { PluginManifest } from '../../../shared/plugins.ts';
import { safeExternal, safePath } from '../filesystem/paths.ts';

export const pluginPackageLimits = Object.freeze({
  packageBytes: 1024 * 1024,
  codeBytes: 512 * 1024,
});
export interface PluginPackageAdapter {
  readonly entryURL: string;
  readonly kind: 'timetable';
  readonly notice: string;
}
export interface PluginPackagePublisher {
  readonly name: string;
  readonly publicKey: string;
}
export interface PluginPackagePayload {
  readonly formatVersion: 1;
  readonly manifest: PluginManifest;
  readonly publisher: PluginPackagePublisher;
  readonly code: string;
  readonly adapter?: PluginPackageAdapter;
}
export interface PluginPackage extends PluginPackagePayload {
  readonly signature: string;
}
/** Signature verification proves key possession, never publisher identity or code safety. */
export interface VerifiedPluginPackage extends PluginPackage {
  readonly fingerprint: string;
  readonly digest: string;
}
export interface InstalledPluginPackage extends VerifiedPluginPackage {
  readonly rollbackVersion?: string;
}
export interface PluginPackageStoreOptions {
  readonly directory: string;
  readonly reservedIDs: readonly string[];
}
interface PackageRecord {
  publisher: PluginPackagePublisher;
  highestVersion: string;
  current?: string;
  previous?: string;
}
interface Registry {
  formatVersion: 1;
  plugins: Record<string, PackageRecord>;
}
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
async function boundedRead(handle: FileHandle, maximum: number): Promise<Buffer> {
  const buffer = Buffer.alloc(maximum + 1);
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
    if (!bytesRead) break;
    offset += bytesRead;
  }
  if (offset > maximum) throw new Error('插件文件超过大小限制');
  return buffer.subarray(0, offset);
}
function exact(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))
  )
    throw new Error('插件包包含缺失或未知字段');
}
function textValue(value: unknown, maximum: number, label: string): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > maximum ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw new Error(label + '无效');
}
function stableVersion(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    value.length > 80 ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
  )
    throw new Error('外部插件只接受稳定语义版本号 X.Y.Z');
}
function compareVersion(left: string, right: string): number {
  const a = left.split('.').map(BigInt),
    b = right.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
function publisher(value: unknown): PluginPackagePublisher {
  if (!isObject(value)) throw new Error('插件发布者无效');
  exact(value, ['name', 'publicKey']);
  textValue(value.name, 100, '插件发布者名称');
  if (typeof value.publicKey !== 'string' || value.publicKey.length > 1024)
    throw new Error('插件发布者公钥无效');
  try {
    const key = createPublicKey(value.publicKey);
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      key.export({ type: 'spki', format: 'pem' }) !== value.publicKey
    )
      throw new Error('encoding');
  } catch {
    throw new Error('插件发布者公钥必须是规范 Ed25519 SPKI PEM');
  }
  return Object.freeze({ name: value.name, publicKey: value.publicKey });
}
export function pluginPublisherFingerprint(publicKey: string): string {
  const key = createPublicKey(publicKey);
  return 'SHA256:' + sha256(key.export({ type: 'spki', format: 'der' }));
}
function payload(value: unknown, reservedIDs: readonly string[]): PluginPackagePayload {
  if (!isObject(value)) throw new Error('插件包无效');
  exact(value, ['formatVersion', 'manifest', 'publisher', 'code'], ['adapter']);
  if (value.formatVersion !== 1) throw new Error('插件包格式版本不兼容');
  const manifest = validatePluginManifest(value.manifest);
  stableVersion(manifest.version);
  if (reservedIDs.includes(manifest.id)) throw new Error('插件包不能替换内置插件');
  if (
    typeof value.code !== 'string' ||
    !value.code.trim() ||
    Buffer.byteLength(value.code) > pluginPackageLimits.codeBytes ||
    value.code.includes('\0')
  )
    throw new Error('插件代码为空、过大或含有无效字符');
  let adapter: PluginPackageAdapter | undefined;
  if (Object.hasOwn(value, 'adapter')) {
    if (!isObject(value.adapter)) throw new Error('课表适配器声明无效');
    exact(value.adapter, ['entryURL', 'kind', 'notice']);
    if (value.adapter.kind !== 'timetable') throw new Error('外部插件仅支持课表适配器');
    textValue(value.adapter.entryURL, 2048, '课表入口网址');
    textValue(value.adapter.notice, 2000, '课表适配器提示');
    let url: URL;
    try {
      url = new URL(value.adapter.entryURL);
    } catch {
      throw new Error('课表入口网址无效');
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !manifest.allowedHosts.includes(url.hostname) ||
      value.adapter.entryURL !== url.href
    )
      throw new Error('课表入口必须是声明域名内的规范 HTTPS 网址');
    if (
      !['website.open', 'timetable.read', 'timetable.import'].every((permission) =>
        manifest.permissions.includes(permission as any),
      )
    )
      throw new Error('课表适配器必须声明打开、读取和导入课表权限');
    adapter = Object.freeze({
      entryURL: url.href,
      kind: 'timetable',
      notice: value.adapter.notice,
    });
  } else if (
    manifest.permissions.some((permission) =>
      ['website.open', 'timetable.read', 'timetable.import'].includes(permission),
    ) ||
    manifest.allowedHosts.length
  ) {
    throw new Error('只有声明课表适配器的插件才能申请教学网站权限和域名');
  }
  return Object.freeze({
    formatVersion: 1,
    manifest,
    publisher: publisher(value.publisher),
    code: value.code,
    ...(adapter ? { adapter } : {}),
  });
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isObject(value))
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return JSON.stringify(value);
  throw new Error('插件包只支持 JSON 数据');
}
/** UTF-8 JSON, recursively sorted object keys; arrays retain their declared order. No signature field. */
export function canonicalPluginPayload(value: PluginPackagePayload): string {
  return canonical(payload(value, []));
}
/** JSON.parse silently accepts duplicate keys; signed package and registry boundaries must not. */
function parseJSON(source: string): unknown {
  let result: unknown;
  try {
    result = JSON.parse(source);
  } catch {
    throw new Error('插件包或安装索引不是有效 JSON');
  }
  let cursor = 0;
  const whitespace = () => {
    while (/\s/.test(source[cursor] ?? '') && cursor < source.length) cursor++;
  };
  const string = () => {
    const start = cursor++;
    while (cursor < source.length) {
      const char = source[cursor++];
      if (char === '\\') cursor++;
      else if (char === '"') return JSON.parse(source.slice(start, cursor)) as string;
    }
    throw new Error('JSON 字符串无效');
  };
  const visit = (depth: number) => {
    if (depth > 16) throw new Error('插件包 JSON 嵌套过深');
    whitespace();
    const char = source[cursor];
    if (char === '"') {
      string();
      return;
    }
    if (char === '{') {
      cursor++;
      whitespace();
      const keys = new Set<string>();
      while (source[cursor] !== '}') {
        const key = string();
        if (keys.has(key)) throw new Error('插件包或安装索引包含重复字段');
        keys.add(key);
        whitespace();
        cursor++;
        visit(depth + 1);
        whitespace();
        if (source[cursor] !== ',') break;
        cursor++;
        whitespace();
      }
      cursor++;
      return;
    }
    if (char === '[') {
      cursor++;
      whitespace();
      while (source[cursor] !== ']') {
        visit(depth + 1);
        whitespace();
        if (source[cursor] !== ',') break;
        cursor++;
        whitespace();
      }
      cursor++;
      return;
    }
    while (cursor < source.length && !/[\s,}\]]/.test(source[cursor])) cursor++;
  };
  visit(0);
  return result;
}
export function verifyPluginPackage(
  source: string | Buffer,
  reservedIDs: readonly string[] = [],
): VerifiedPluginPackage {
  if (Buffer.byteLength(source) > pluginPackageLimits.packageBytes)
    throw new Error('插件包超过 1 MiB 上限');
  const value = parseJSON(
    typeof source === 'string' ? source : new TextDecoder('utf-8', { fatal: true }).decode(source),
  );
  if (!isObject(value)) throw new Error('插件包无效');
  exact(value, ['formatVersion', 'manifest', 'publisher', 'code', 'signature'], ['adapter']);
  const { signature, ...body } = value;
  const valid = payload(body, reservedIDs);
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature))
    throw new Error('插件包 Ed25519 签名格式无效');
  const bytes = Buffer.from(signature, 'base64');
  if (
    bytes.length !== 64 ||
    bytes.toString('base64') !== signature ||
    !verify(null, Buffer.from(canonical(valid)), valid.publisher.publicKey, bytes)
  )
    throw new Error('插件包签名无效，文件可能已被修改');
  const signed = { ...valid, signature };
  return Object.freeze({
    ...signed,
    fingerprint: pluginPublisherFingerprint(valid.publisher.publicKey),
    digest: sha256(canonical(signed)),
  });
}
export async function verifyPluginPackageFile(
  file: string,
  reservedIDs: readonly string[] = [],
): Promise<VerifiedPluginPackage> {
  const source = await safeExternal(file);
  if (path.extname(source) !== '.teachshell-plugin')
    throw new Error('请选择 .teachshell-plugin 文件');
  const handle = await fs.open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > pluginPackageLimits.packageBytes)
      throw new Error('插件包类型无效或超过 1 MiB 上限');
    bytes = await boundedRead(handle, pluginPackageLimits.packageBytes);
  } finally {
    await handle.close();
  }
  return verifyPluginPackage(bytes, reservedIDs);
}
function signedPackage(value: PluginPackage): PluginPackage {
  return {
    formatVersion: value.formatVersion,
    manifest: value.manifest,
    publisher: value.publisher,
    code: value.code,
    ...(value.adapter ? { adapter: value.adapter } : {}),
    signature: value.signature,
  };
}
function validateRegistry(value: unknown, reservedIDs: readonly string[]): Registry {
  if (!isObject(value)) throw new Error('插件安装索引损坏');
  exact(value, ['formatVersion', 'plugins']);
  if (value.formatVersion !== 1 || !isObject(value.plugins))
    throw new Error('插件安装索引版本不兼容');
  const plugins: Record<string, PackageRecord> = Object.create(null);
  if (Object.keys(value.plugins).length > 256) throw new Error('插件安装数量超过限制');
  for (const [id, raw] of Object.entries(value.plugins)) {
    if (!/^[a-z][a-z0-9-]{1,79}$/.test(id) || reservedIDs.includes(id) || !isObject(raw))
      throw new Error('插件安装索引记录无效');
    exact(raw, ['publisher', 'highestVersion'], ['current', 'previous']);
    stableVersion(raw.highestVersion);
    for (const key of ['current', 'previous'])
      if (
        Object.hasOwn(raw, key) &&
        (typeof raw[key] !== 'string' || !/^[a-f0-9]{64}$/.test(raw[key]))
      )
        throw new Error('插件安装对象标识无效');
    if (raw.previous && (!raw.current || raw.previous === raw.current))
      throw new Error('插件回滚记录无效');
    plugins[id] = {
      publisher: publisher(raw.publisher),
      highestVersion: raw.highestVersion,
      ...(raw.current ? { current: raw.current as string } : {}),
      ...(raw.previous ? { previous: raw.previous as string } : {}),
    };
  }
  return { formatVersion: 1, plugins };
}

/** Stores signed data only. Executable text is never evaluated or imported by this repository. */
export class PluginPackageStore {
  private directory = '';
  private queue: Promise<unknown> = Promise.resolve();
  private failed = false;
  private readonly options: PluginPackageStoreOptions;
  private constructor(options: PluginPackageStoreOptions) {
    this.options = Object.freeze({
      ...options,
      reservedIDs: Object.freeze([...options.reservedIDs]),
    });
  }
  static async open(options: PluginPackageStoreOptions): Promise<PluginPackageStore> {
    const store = new PluginPackageStore(options);
    store.directory = await safeExternal(options.directory, true);
    await fs.mkdir(store.directory, { recursive: true, mode: 0o700 });
    await store.location('objects', true);
    await fs.mkdir(path.join(store.directory, 'objects'), { recursive: true, mode: 0o700 });
    await store.recover();
    const registry = await store.read('registry.json', 1024 * 1024);
    if (registry === undefined) {
      if ((await fs.readdir(await store.location('objects'))).length)
        throw new Error('插件安装索引缺失，已保留包文件并停止加载');
      await store.publish({ formatVersion: 1, plugins: {} }, undefined);
    } else validateRegistry(parseJSON(registry.toString('utf8')), options.reservedIDs);
    return store;
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const work = this.queue.then(async () => {
      if (this.failed) throw new Error('插件安装事务未恢复，请重新打开资料库');
      return action();
    });
    this.queue = work.catch(() => {});
    return work;
  }
  private async location(relative: string, missing = false): Promise<string> {
    await safeExternal(this.directory);
    const target = await safePath(this.directory, relative, true);
    if (!missing) await safeExternal(target);
    return target;
  }
  private async read(relative: string, maximum: number): Promise<Buffer | undefined> {
    const target = await this.location(relative, true);
    let handle;
    try {
      handle = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > maximum) throw new Error('插件文件类型无效或超过大小限制');
      return await boundedRead(handle, maximum);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    } finally {
      await handle?.close();
    }
  }
  private async writeNew(relative: string, bytes: string | Buffer): Promise<void> {
    const target = await this.location(relative, true);
    const handle = await fs.open(target, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      await fs.rm(target, { force: true }).catch(() => {});
      throw error;
    }
  }
  private async discardObject(digest: string): Promise<void> {
    // Deleting a quarantined symbolic link is safe; only its parent directory is traversed.
    const directory = await this.location('objects');
    try {
      await fs.unlink(path.join(directory, digest + '.teachshell-plugin'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  private async syncDirectory(relative?: string): Promise<void> {
    if (process.platform === 'win32') return;
    const handle = await fs.open(relative ? await this.location(relative) : this.directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  private async registry(): Promise<{ value: Registry; bytes: Buffer }> {
    const bytes = await this.read('registry.json', 1024 * 1024);
    if (!bytes) throw new Error('插件安装索引缺失，已停止管理');
    return {
      value: validateRegistry(parseJSON(bytes.toString('utf8')), this.options.reservedIDs),
      bytes,
    };
  }
  private async recover(): Promise<void> {
    const bytes = await this.read('transaction.json', 4096);
    if (!bytes) return;
    const record = parseJSON(bytes.toString('utf8'));
    if (!isObject(record)) throw new Error('插件安装事务损坏');
    exact(record, ['formatVersion', 'backup']);
    if (
      record.formatVersion !== 1 ||
      typeof record.backup !== 'string' ||
      !/^\.rollback-[a-f0-9-]{36}\.tmp$/.test(record.backup)
    )
      throw new Error('插件安装恢复记录无效');
    const backup = await this.read(record.backup, 1024 * 1024);
    if (!backup) throw new Error('插件安装恢复副本缺失，已停止管理');
    validateRegistry(parseJSON(backup.toString('utf8')), this.options.reservedIDs);
    // Keep the backup until the transaction marker is durably gone, so recovery itself is repeatable.
    const temp = '.recovery-' + randomUUID() + '.tmp';
    await this.writeNew(temp, backup);
    await fs.rename(await this.location(temp), await this.location('registry.json', true));
    await this.syncDirectory();
    await fs.unlink(await this.location('transaction.json'));
    await this.syncDirectory();
    await fs.rm(await this.location(record.backup), { force: true });
  }
  private async publish(value: Registry, previous: Buffer | undefined): Promise<void> {
    const encoded = canonical(value) + '\n';
    if (Buffer.byteLength(encoded) > 1024 * 1024) throw new Error('插件安装索引超过大小限制');
    const temp = '.install-' + randomUUID() + '.tmp',
      backup = '.rollback-' + randomUUID() + '.tmp';
    let journal = false,
      published = false,
      committed = false;
    try {
      await this.writeNew(temp, encoded);
      if (previous) {
        await this.writeNew(backup, previous);
        await this.writeNew(
          'transaction.json',
          JSON.stringify({ formatVersion: 1, backup }) + '\n',
        );
        journal = true;
        await this.syncDirectory();
      }
      const current = await this.read('registry.json', 1024 * 1024);
      if (
        (previous === undefined) !== (current === undefined) ||
        (previous && !previous.equals(current!))
      )
        throw new Error('插件安装索引已被修改，请重新操作');
      await fs.rename(await this.location(temp), await this.location('registry.json', true));
      published = true;
      await this.syncDirectory();
      if (journal) await fs.unlink(await this.location('transaction.json'));
      await this.syncDirectory();
      committed = true;
      // The durably removed transaction marker is the commit point.
    } catch (error) {
      if (journal) {
        try {
          if (published) {
            // The marker may already have been unlinked when its directory flush failed.
            if (!(await this.read('transaction.json', 4096)))
              await this.writeNew(
                'transaction.json',
                JSON.stringify({ formatVersion: 1, backup }) + '\n',
              );
            await this.recover();
          } else {
            // No publication occurred: do not overwrite a concurrent external index edit.
            await fs.rm(await this.location('transaction.json', true), { force: true });
            await this.syncDirectory();
          }
          journal = false;
        } catch (recovery) {
          this.failed = true;
          throw new Error(
            '插件安装失败且恢复未完成，已停止管理：' + message(error) + '；' + message(recovery),
          );
        }
      } else if (published && !previous) {
        await fs.rm(await this.location('registry.json'), { force: true }).catch(() => {});
      }
      throw error;
    } finally {
      await fs.rm(await this.location(temp, true), { force: true }).catch(() => {});
      if (committed || !journal)
        await fs.rm(await this.location(backup, true), { force: true }).catch(() => {});
    }
  }
  private async object(digest: string): Promise<VerifiedPluginPackage> {
    const bytes = await this.read(
      'objects/' + digest + '.teachshell-plugin',
      pluginPackageLimits.packageBytes,
    );
    if (!bytes) throw new Error('已安装插件包缺失');
    const pkg = verifyPluginPackage(bytes, this.options.reservedIDs);
    if (pkg.digest !== digest) throw new Error('已安装插件包内容与安装记录不符');
    return pkg;
  }
  private matches(pkg: VerifiedPluginPackage, id: string, record: PackageRecord): void {
    if (
      pkg.manifest.id !== id ||
      pkg.publisher.publicKey !== record.publisher.publicKey ||
      compareVersion(pkg.manifest.version, record.highestVersion) > 0
    )
      throw new Error('已安装插件身份与发布者记录不符');
  }
  private updateAllowed(pkg: VerifiedPluginPackage, registry: Registry): void {
    const previous = Object.hasOwn(registry.plugins, pkg.manifest.id)
      ? registry.plugins[pkg.manifest.id]
      : undefined;
    if (!previous) {
      if (Object.keys(registry.plugins).length >= 256) throw new Error('插件安装数量超过限制');
      return;
    }
    if (previous.publisher.publicKey !== pkg.publisher.publicKey)
      throw new Error('该插件 ID 已绑定另一发布者公钥，卸载后仍保留绑定');
    const comparison = compareVersion(pkg.manifest.version, previous.highestVersion);
    if (comparison < 0 || (previous.current && comparison === 0))
      throw new Error('插件更新版本必须高于已安装过的最高版本；请使用专用回滚操作');
  }
  async inspect(file: string): Promise<VerifiedPluginPackage> {
    const pkg = await verifyPluginPackageFile(file, this.options.reservedIDs);
    return this.serial(async () => {
      this.updateAllowed(pkg, (await this.registry()).value);
      return pkg;
    });
  }
  list(): Promise<{
    packages: InstalledPluginPackage[];
    warnings: string[];
    rejected: { id: string; error: string }[];
  }> {
    return this.serial(async () => {
      const { value } = await this.registry(),
        packages: InstalledPluginPackage[] = [],
        warnings: string[] = [],
        rejected: { id: string; error: string }[] = [];
      for (const [id, record] of Object.entries(value.plugins)) {
        if (!record.current) continue;
        try {
          const pkg = await this.object(record.current);
          this.matches(pkg, id, record);
          let rollbackVersion: string | undefined;
          if (record.previous) {
            try {
              const old = await this.object(record.previous);
              this.matches(old, id, record);
              if (compareVersion(old.manifest.version, pkg.manifest.version) >= 0)
                throw new Error('回滚版本不是较早版本');
              rollbackVersion = old.manifest.version;
            } catch (error) {
              warnings.push(id + ' 的回滚包已隔离：' + message(error));
            }
          }
          packages.push(Object.freeze({ ...pkg, ...(rollbackVersion ? { rollbackVersion } : {}) }));
        } catch (error) {
          warnings.push(id + ' 已隔离：' + message(error));
          rejected.push({ id, error: message(error) });
        }
      }
      return { packages, warnings, rejected };
    });
  }
  install(candidate: VerifiedPluginPackage): Promise<InstalledPluginPackage> {
    const pkg = verifyPluginPackage(canonical(signedPackage(candidate)), this.options.reservedIDs);
    return this.serial(async () => {
      const { value, bytes } = await this.registry();
      this.updateAllowed(pkg, value);
      const old = Object.hasOwn(value.plugins, pkg.manifest.id)
        ? value.plugins[pkg.manifest.id]
        : undefined;
      let current: VerifiedPluginPackage | undefined;
      if (old?.current) {
        try {
          current = await this.object(old.current);
          this.matches(current, pkg.manifest.id, old);
        } catch {
          current =
            undefined; /* Same-key, strictly newer repair may replace a quarantined package. */
        }
      }
      const objectName = 'objects/' + pkg.digest + '.teachshell-plugin';
      const existing = await this.read(objectName, pluginPackageLimits.packageBytes);
      try {
        if (existing) await this.object(pkg.digest);
        else await this.writeNew(objectName, canonical(signedPackage(pkg)));
        await this.syncDirectory('objects');
      } catch (error) {
        if (!existing) await this.discardObject(pkg.digest).catch(() => {});
        throw error;
      }
      value.plugins[pkg.manifest.id] = {
        publisher: pkg.publisher,
        highestVersion: pkg.manifest.version,
        current: pkg.digest,
        ...(current && old?.current ? { previous: old.current } : {}),
      };
      try {
        await this.publish(value, bytes);
      } catch (error) {
        // Keep every previously installed version; only the unreferenced candidate can be discarded.
        if (pkg.digest !== old?.current && pkg.digest !== old?.previous && !this.failed)
          await this.discardObject(pkg.digest).catch(() => {});
        throw error;
      }
      if (old?.previous) await this.discardObject(old.previous).catch(() => {});
      if (old?.current && !current) await this.discardObject(old.current).catch(() => {});
      return Object.freeze({
        ...pkg,
        ...(current ? { rollbackVersion: current.manifest.version } : {}),
      });
    });
  }
  rollback(
    id: string,
    expectedCurrentDigest?: string,
    expectedRollbackVersion?: string,
  ): Promise<InstalledPluginPackage> {
    return this.serial(async () => {
      const { value, bytes } = await this.registry();
      const record = Object.hasOwn(value.plugins, id) ? value.plugins[id] : undefined;
      if (!record?.current || !record.previous) throw new Error('该插件没有可回滚的上一版本');
      if (expectedCurrentDigest !== undefined && expectedCurrentDigest !== record.current)
        throw new Error('插件版本在确认期间已变化，请重新确认回滚');
      const current = await this.object(record.current),
        previous = await this.object(record.previous);
      this.matches(current, id, record);
      this.matches(previous, id, record);
      if (
        expectedRollbackVersion !== undefined &&
        expectedRollbackVersion !== previous.manifest.version
      )
        throw new Error('插件回滚版本在确认期间已变化，请重新确认');
      if (compareVersion(previous.manifest.version, current.manifest.version) >= 0)
        throw new Error('只能回滚到直属上一版本');
      const abandoned = record.current;
      value.plugins[id] = {
        publisher: record.publisher,
        highestVersion: record.highestVersion,
        current: record.previous,
      };
      await this.publish(value, bytes);
      await this.discardObject(abandoned).catch(() => {});
      return previous;
    });
  }
  remove(id: string, expectedCurrentDigest?: string): Promise<void> {
    return this.serial(async () => {
      const { value, bytes } = await this.registry();
      const record = Object.hasOwn(value.plugins, id) ? value.plugins[id] : undefined;
      if (!record?.current) throw new Error('该外部插件未安装');
      if (expectedCurrentDigest !== undefined && expectedCurrentDigest !== record.current)
        throw new Error('插件版本在确认期间已变化，请重新确认卸载');
      value.plugins[id] = { publisher: record.publisher, highestVersion: record.highestVersion };
      await this.publish(value, bytes);
      for (const digest of [record.current, record.previous])
        if (digest) await this.discardObject(digest);
    });
  }
}
