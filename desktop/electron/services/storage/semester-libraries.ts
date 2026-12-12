import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SemesterLibrary } from '../../../shared/api.ts';
import { exists, safeExternal, safePath } from '../filesystem/paths.ts';
import { resolvePortablePath } from './portable.ts';

function semesterName(input: string) {
  const name = input.trim().normalize('NFC');
  if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(input))
    throw new Error('请输入 1 至 60 个字符的学期名称，不可包含换行或控制字符');
  return name;
}
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
const sameRoot = (a: string, b: string) => path.relative(a, b) === '';
function contains(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

/** Reading the catalog never probes an offline volume. Its records are identifiers, not handles. */
export function loadSemesters(raw: unknown, portableRoot?: string): SemesterLibrary[] {
  const parsed = z
    .array(
      z
        .object({
          id: z.string().uuid(),
          name: z.string(),
          root: z.string().min(1),
        })
        .strict(),
    )
    .safeParse(raw);
  if (!parsed.success) throw new Error('学期资料库列表损坏，请检查 desktop-settings.json');
  const records: SemesterLibrary[] = [];
  for (const entry of parsed.data) {
    const root = resolvePortablePath(entry.root, portableRoot);
    if (!path.isAbsolute(root) || root.includes('\0') || path.resolve(root) !== root)
      throw new Error('学期资料库路径无效');
    const name = semesterName(entry.name);
    if (
      records.some(
        (item) =>
          item.id.toLowerCase() === entry.id.toLowerCase() ||
          nameKey(item.name) === nameKey(name) ||
          contains(item.root, root) ||
          contains(root, item.root),
      )
    )
      throw new Error('学期资料库列表包含重复或嵌套的记录');
    records.push({ id: entry.id, name, root });
  }
  return records;
}

export function findSemester(records: SemesterLibrary[], id: string) {
  const found = records.find((item) => item.id === id);
  if (!found) throw new Error('找不到该学期，请刷新列表后重试');
  return found;
}

async function directoryIdentity(root: string) {
  const stat = await fs.lstat(root, { bigint: true });
  if (!stat.isDirectory()) throw new Error('学期资料库路径不是目录');
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
}

/** All methods run inside SettingsService's queue. Only its save publishes a new catalog. */
export class SemesterDirectories {
  private profile: string;
  private pending = new Map<string, { id: string; name: string; identity: string }>();
  constructor(profile: string) {
    this.profile = profile;
  }

  name(records: SemesterLibrary[], input: string, root?: string) {
    const name = semesterName(input);
    if (
      records.some((item) => item.root !== root && nameKey(item.name) === nameKey(name)) ||
      [...this.pending].some(([dir, item]) => dir !== root && nameKey(item.name) === nameKey(name))
    )
      throw new Error('学期名称已存在，请换一个名称');
    return name;
  }

  register(records: SemesterLibrary[], root: string, input?: string): SemesterLibrary[] {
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
          ? '默认学期'
          : folder;
      const used = new Set(
        [...records, ...this.pending.values()].map((item) => nameKey(item.name)),
      );
      name = base;
      for (let i = 2; used.has(nameKey(name)); i++) {
        const suffix = ' ' + i;
        name = (base.length + suffix.length > 60 ? '学期' : base) + suffix;
      }
    }
    name = this.name(records, name, previous?.root ?? root);
    if (previous && previous === records[0] && previous.name === name && previous.root === root)
      return records;
    return [
      { id: previous?.id ?? reservation?.id ?? randomUUID(), name, root },
      ...records.filter((item) => item !== previous),
    ];
  }

  async validate(records: SemesterLibrary[], input: string, allowMissing = false): Promise<string> {
    if (!path.isAbsolute(input) || input.includes('\0')) throw new Error('学期资料库路径无效');
    try {
      const target = await safeExternal(input, allowMissing);
      let ancestor = target;
      while (allowMissing && !(await exists(ancestor))) {
        const parent = path.dirname(ancestor);
        if (parent === ancestor) throw new Error('学期资料库所在磁盘不可用');
        ancestor = parent;
      }
      if (!(await fs.lstat(ancestor)).isDirectory()) throw new Error('学期资料库路径不是目录');
      // Resolve existing ancestors so aliases on case-insensitive volumes cannot evade containment.
      const root = path.join(await fs.realpath(ancestor), path.relative(ancestor, target));
      const profile = await fs.realpath(this.profile);
      if (contains(root, profile) || sameRoot(root, path.join(profile, 'Semesters')))
        throw new Error('学期资料库不能包含应用数据目录或其他学期');
      for (const entry of records) {
        if (sameRoot(entry.root, root)) continue;
        if (contains(root, entry.root) || contains(entry.root, root))
          throw new Error('学期资料库不能相互嵌套，请选择独立目录');
      }
      // Also exclude files/ and History/ inside a library no longer on the list.
      for (let dir = path.dirname(root); dir !== path.dirname(dir); dir = path.dirname(dir)) {
        if (await exists(path.join(dir, '.teachshelf-electron.json')))
          throw new Error('不能在其他资料库内嵌套学期');
      }
      const pending = this.pending.get(root);
      if (pending && (await directoryIdentity(root)) !== pending.identity)
        throw new Error('新学期目录已被替换，请重新创建');
      return root;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new Error('学期资料库暂不可用，请连接原磁盘或重新打开已有资料库');
      throw error;
    }
  }

  async existing(records: SemesterLibrary[], input: string) {
    const root = await this.validate(records, input);
    for (const name of ['library.json', '.teachshelf-electron.json']) {
      const file = await safePath(root, name, true);
      if (!(await exists(file)) || !(await fs.lstat(file)).isFile())
        throw new Error('学期资料库索引或标记缺失，未创建空库');
    }
    return root;
  }

  async create(records: SemesterLibrary[], input: string) {
    const name = this.name(records, input);
    const id = randomUUID();
    const root = await this.validate(records, path.join(this.profile, 'Semesters', id), true);
    const parent = path.dirname(root);
    if (!(await exists(parent))) await fs.mkdir(parent, { mode: 0o700 });
    await safeExternal(parent);
    await fs.mkdir(root, { mode: 0o700 });
    this.pending.set(root, { id, name, identity: await directoryIdentity(root) });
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
