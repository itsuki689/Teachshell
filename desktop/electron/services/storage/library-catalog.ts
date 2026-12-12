import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LibraryEntry, LibraryKind } from '../../../shared/api.ts';
import { exists, safeExternal, safePath } from '../filesystem/paths.ts';
import { resolvePortablePath } from './portable.ts';

export const libraryKind = z.enum(['general', 'semester']);
const legacyEntry = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    root: z.string().min(1),
  })
  .strict();
export const semesterStatus = z.enum(['normal', 'current', 'archived']);
const catalogEntry = legacyEntry.extend({
  kind: libraryKind,
  currentSemester: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export function setSemesterStatus(
  records: LibraryEntry[],
  entry: LibraryEntry,
  status: z.infer<typeof semesterStatus>,
) {
  semesterStatus.parse(status);
  if (entry.kind !== 'semester' && status !== 'normal')
    throw new Error('仅学期资料库可以设置学期状态');
  delete entry.currentSemester;
  delete entry.archived;
  if (status === 'current') {
    for (const item of records) delete item.currentSemester;
    entry.currentSemester = true;
  } else if (status === 'archived') entry.archived = true;
}

function inferredKind(root: string): LibraryKind {
  // Only the previous app's generated semester directories encode a kind.
  return path.basename(path.dirname(root)) === 'Semesters' &&
    z.string().uuid().safeParse(path.basename(root)).success
    ? 'semester'
    : 'general';
}

function libraryName(input: string) {
  const name = input.trim().normalize('NFC');
  if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(input))
    throw new Error('请输入 1 至 60 个字符的资料库名称，不可包含换行或控制字符');
  return name;
}
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
function uniqueName(base: string, entries: { name: string }[]) {
  const used = new Set(entries.map((item) => nameKey(item.name)));
  let name = base;
  for (let i = 2; used.has(nameKey(name)); i++) {
    const suffix = ' ' + i;
    name = (base.length + suffix.length > 60 ? '资料库' : base) + suffix;
  }
  return name;
}
const sameRoot = (a: string, b: string) => path.relative(a, b) === '';
function contains(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/** Reading the catalog never probes an offline volume. Its records are identifiers, not handles. */
export function loadLibraries(raw: unknown, portableRoot?: string, legacy = false): LibraryEntry[] {
  const schema = legacy
    ? legacyEntry.transform((entry) => ({ ...entry, kind: inferredKind(entry.root) }))
    : catalogEntry;
  const parsed = schema.array().safeParse(raw);
  if (!parsed.success) throw new Error('资料库列表损坏，请检查 desktop-settings.json');
  const records: LibraryEntry[] = [];
  for (const entry of parsed.data as LibraryEntry[]) {
    if (
      ((entry.archived || entry.currentSemester) && entry.kind !== 'semester') ||
      (entry.currentSemester && (entry.archived || records.some((item) => item.currentSemester)))
    )
      throw new Error('学期状态无效，最多只能指定一个当前学期');
    const root = resolvePortablePath(entry.root, portableRoot);
    if (!path.isAbsolute(root) || root.includes('\0') || path.resolve(root) !== root)
      throw new Error('资料库路径无效');
    const name = libraryName(entry.name);
    if (
      records.some(
        (item) =>
          item.id.toLowerCase() === entry.id.toLowerCase() ||
          nameKey(item.name) === nameKey(name) ||
          contains(item.root, root) ||
          contains(root, item.root),
      )
    )
      throw new Error('资料库列表包含重复或嵌套的记录');
    records.push({ ...entry, name, root });
  }
  if (legacy) {
    const initial = records.find(
      (item) => item.name === '默认学期' && /^library$/i.test(path.basename(item.root)),
    );
    if (initial) initial.name = uniqueName('默认资料库', records);
  }
  return records;
}

export function findLibrary(records: LibraryEntry[], id: string) {
  const found = records.find((item) => item.id === id);
  if (!found) throw new Error('找不到该资料库，请刷新列表后重试');
  return found;
}

async function directoryIdentity(root: string) {
  const stat = await fs.lstat(root, { bigint: true });
  if (!stat.isDirectory()) throw new Error('资料库路径不是目录');
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
}

/** All methods run inside SettingsService's queue. Only its save publishes a new catalog. */
export class LibraryDirectories {
  private profile: string;
  private pending = new Map<
    string,
    { id: string; name: string; kind: LibraryKind; identity: string; current: boolean }
  >();
  constructor(profile: string) {
    this.profile = profile;
  }

  name(records: LibraryEntry[], input: string, root?: string) {
    const name = libraryName(input);
    if (
      records.some((item) => item.root !== root && nameKey(item.name) === nameKey(name)) ||
      [...this.pending].some(([dir, item]) => dir !== root && nameKey(item.name) === nameKey(name))
    )
      throw new Error('资料库名称已存在，请换一个名称');
    return name;
  }

  register(records: LibraryEntry[], root: string, input?: string): LibraryEntry[] {
    const previous = records.find((item) => sameRoot(item.root, root));
    const reservation = this.pending.get(root);
    let name = input ?? reservation?.name ?? previous?.name;
    if (name === undefined) {
      const folder = path.basename(root).normalize('NFC').trim();
      const base =
        !folder ||
        /^library$/i.test(folder) ||
        z.string().uuid().safeParse(folder).success ||
        folder.length > 60 ||
        /[\x00-\x1f\x7f]/.test(folder)
          ? '默认资料库'
          : folder;
      name = uniqueName(base, [...records, ...this.pending.values()]);
    }
    name = this.name(records, name, previous?.root ?? root);
    if (previous && previous === records[0] && previous.name === name && previous.root === root)
      return records;
    const kind = previous?.kind ?? reservation?.kind ?? inferredKind(root);
    const entry = {
      ...previous,
      id: previous?.id ?? reservation?.id ?? randomUUID(),
      name,
      root,
      kind,
    };
    const result = [
      entry,
      ...records.filter((item) => item !== previous).map((item) => ({ ...item })),
    ];
    // Do not change the old catalog until the new library is durably opened.
    if (reservation?.current) setSemesterStatus(result, entry, 'current');
    return result;
  }

  async validate(records: LibraryEntry[], input: string, allowMissing = false): Promise<string> {
    if (!path.isAbsolute(input) || input.includes('\0')) throw new Error('资料库路径无效');
    try {
      const target = await safeExternal(input, allowMissing);
      let ancestor = target;
      while (allowMissing && !(await exists(ancestor))) {
        const parent = path.dirname(ancestor);
        if (parent === ancestor) throw new Error('资料库所在磁盘不可用');
        ancestor = parent;
      }
      if (!(await fs.lstat(ancestor)).isDirectory()) throw new Error('资料库路径不是目录');
      // Resolve existing ancestors so aliases on case-insensitive volumes cannot evade containment.
      const root = path.join(await fs.realpath(ancestor), path.relative(ancestor, target));
      const profile = await fs.realpath(this.profile);
      if (
        contains(root, profile) ||
        sameRoot(root, path.join(profile, 'Libraries')) ||
        sameRoot(root, path.join(profile, 'Semesters'))
      )
        throw new Error('资料库不能包含应用数据目录或其他资料库');
      for (const entry of records) {
        if (sameRoot(entry.root, root)) continue;
        if (contains(root, entry.root) || contains(entry.root, root))
          throw new Error('资料库不能相互嵌套，请选择独立目录');
      }
      // Also exclude files/ and History/ inside a library no longer on the list.
      for (let dir = path.dirname(root); dir !== path.dirname(dir); dir = path.dirname(dir)) {
        if (await exists(path.join(dir, '.teachshelf-electron.json')))
          throw new Error('不能在其他资料库内嵌套资料库');
      }
      const pending = this.pending.get(root);
      if (pending && (await directoryIdentity(root)) !== pending.identity)
        throw new Error('新资料库目录已被替换，请重新创建');
      return root;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error('资料库暂不可用，请连接原磁盘或重新打开已有资料库');
      throw error;
    }
  }

  async existing(records: LibraryEntry[], input: string) {
    const root = await this.validate(records, input);
    for (const name of ['library.json', '.teachshelf-electron.json']) {
      const file = await safePath(root, name, true);
      if (!(await exists(file)) || !(await fs.lstat(file)).isFile())
        throw new Error('资料库索引或标记缺失，未创建空库');
    }
    return root;
  }

  async create(records: LibraryEntry[], input: string, kind: LibraryKind, current = false) {
    libraryKind.parse(kind);
    if (current && kind !== 'semester') throw new Error('仅学期资料库可以设为当前学期');
    const name = this.name(records, input);
    const id = randomUUID();
    const root = await this.validate(records, path.join(this.profile, 'Libraries', id), true);
    const parent = path.dirname(root);
    if (!(await exists(parent))) await fs.mkdir(parent, { mode: 0o700 });
    await safeExternal(parent);
    await fs.mkdir(root, { mode: 0o700 });
    this.pending.set(root, { id, name, kind, current, identity: await directoryIdentity(root) });
    return root;
  }

  async release(root: string, registered: boolean) {
    const reservation = this.pending.get(root);
    if (!reservation) return;
    this.pending.delete(root);
    if (registered) return;
    // Never recursively remove a library, a replacement directory, or a user's files.
    if (!(await safeExternal(root).catch(() => undefined))) return;
    if ((await directoryIdentity(root).catch(() => undefined)) !== reservation.identity) return;
    try {
      await fs.rmdir(root);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw error;
    }
  }
}
