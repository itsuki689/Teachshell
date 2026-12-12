import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { swiftNow, type LibraryState, type MaterialFolder } from '../../../shared/model.ts';
import {
  courseDirectory,
  materialRoot,
  folderDirectory,
  safePath,
  safeExternal,
  exists,
  identity,
} from '../filesystem/paths.ts';
import type { Entry, Observation } from '../filesystem/library-scan.ts';

function tracked(s: LibraryState) {
  const result: Record<string, string> = {};
  for (const c of s.courses) {
    result['course:' + c.id] = courseDirectory(c);
    result['root:' + c.id] = materialRoot(s, c.id);
  }
  for (const f of s.materialFolders) result['folder:' + f.id] = folderDirectory(s, f);
  for (const m of s.materials) if (m.isManaged) result['file:' + m.id] = m.storedPath;
  return result;
}

export async function collectObservations(
  root: string,
  state: LibraryState,
  previous: Readonly<Record<string, Observation>>,
  entries?: ReadonlyMap<string, Entry>,
) {
  const next: Record<string, Observation> = {};
  const missing = new Set<string>();
  for (const c of state.courses)
    if (c.isMissing) {
      missing.add('course:' + c.id);
      missing.add('root:' + c.id);
    }
  for (const f of state.materialFolders) if (f.isMissing) missing.add('folder:' + f.id);
  for (const m of state.materials) if (m.isMissing) missing.add('file:' + m.id);
  for (const [key, relative] of Object.entries(tracked(state))) {
    if (missing.has(key)) {
      if (previous[key]) next[key] = previous[key];
      continue;
    }
    if (entries) {
      // synchronize() has already safely walked this tree. Keep that scan's
      // path/identity pairing rather than restating every tracked file.
      const entry = entries.get(relative);
      if (entry) next[key] = { path: relative, identity: entry.identity, size: entry.size };
      else if (previous[key]) next[key] = previous[key];
    } else {
      // Writes may have moved or imported files since the preceding scan.
      // Recheck their paths and identities before publishing observations.
      const p = await safePath(root, relative);
      if (await exists(p)) {
        const st = await fs.lstat(p);
        next[key] = { path: relative, identity: identity(st), size: st.size };
      } else if (previous[key]) next[key] = previous[key];
    }
  }
  return next;
}

/** Apply one scan to a private draft. Only Repository publishes committed changes. */
export async function reconcileIndex(
  s: LibraryState,
  entries: ReadonlyMap<string, Entry>,
  observations: Readonly<Record<string, Observation>>,
) {
  const identities = new Map<string, Entry[]>();
  for (const entry of entries.values()) {
    const entryIdentity = entry.identity;
    const matches = identities.get(entryIdentity);
    if (matches) matches.push(entry);
    else identities.set(entryIdentity, [entry]);
  }

  const paths = tracked(s);
  const locate = (key: string, missing?: boolean) => {
    const ob = observations[key];
    const matches = ob ? (identities.get(ob.identity) ?? []) : [];
    const exact = entries.get(paths[key]);
    return (
      (ob && exact?.identity === ob.identity ? exact : undefined) ??
      (matches.length === 1 ? matches[0] : undefined) ??
      (!missing ? exact : undefined)
    );
  };
  for (const c of s.courses) {
    const e = locate('course:' + c.id, c.isMissing);
    if (e?.directory) {
      delete c.isMissing;
      if (e.path !== paths['course:' + c.id]) {
        c.storageDirectory = e.path;
        c.name = path.posix.basename(e.path).replace(new RegExp(' \\[' + c.id + '\\]$'), '');
      }
      const r = locate('root:' + c.id);
      if (r && path.posix.dirname(r.path) === e.path)
        c.materialRootName = path.posix.basename(r.path);
    } else c.isMissing = true;
  }
  const anchors = new Map<string, { courseID?: string; folderID?: string }>([
    ['files', {}],
    ['files/未分类', {}],
    ['files/未分类/资料', {}],
  ]);
  for (const c of s.courses)
    if (!c.isMissing) {
      anchors.set(courseDirectory(c), { courseID: c.id });
      anchors.set(materialRoot(s, c.id), { courseID: c.id });
    }
  const locatedFolders = new Map<string, MaterialFolder>();
  for (const f of s.materialFolders) {
    const e = locate('folder:' + f.id, f.isMissing);
    if (e?.directory && !anchors.has(e.path)) {
      locatedFolders.set(e.path, f);
      delete f.isMissing;
    } else f.isMissing = true;
  }
  const ensureFolder = (rel: string): { courseID?: string; folderID?: string } => {
    const anchor = anchors.get(rel);
    if (anchor) return anchor;
    const entry = entries.get(rel);
    if (!entry?.directory) throw new Error('文件夹不存在：' + rel);
    const parent = ensureFolder(path.posix.dirname(rel));
    let f = locatedFolders.get(rel);
    if (!f) {
      f = {
        id: randomUUID().toUpperCase(),
        name: path.posix.basename(rel),
        courseID: parent.courseID,
        parentID: parent.folderID,
        createdAt: swiftNow(),
      };

      s.materialFolders.push(f);
      locatedFolders.set(rel, f);
    }
    f.courseID = parent.courseID;
    f.parentID = parent.folderID;
    f.name = path.posix.basename(rel);
    f.storageDirectory = rel;
    delete f.isMissing;
    const result = { courseID: f.courseID, folderID: f.id };
    anchors.set(rel, result);
    return result;
  };
  for (const p of [...locatedFolders.keys()].sort()) ensureFolder(p);
  const foldersByID = new Map(s.materialFolders.map((f) => [f.id, f]));
  for (let pass = 0; pass < s.materialFolders.length; pass++) {
    let changed = false;
    for (const f of s.materialFolders)
      if (f.isMissing && f.parentID) {
        const parent = foldersByID.get(f.parentID);
        if (parent && f.courseID !== parent.courseID) {
          f.courseID = parent.courseID;
          changed = true;
        }
      }
    if (!changed) break;
  }
  for (const m of s.materials) {
    if (m.folderID) {
      const folder = foldersByID.get(m.folderID);
      if (folder) m.courseID = folder.courseID;
    }
    if (!m.isManaged) {
      try {
        const external = await safeExternal(m.storedPath);
        const stat = await fs.stat(external);
        if (!stat.isFile()) throw new Error('引用不是文件');
        m.size = stat.size;
        delete m.isMissing;
      } catch {
        m.isMissing = true;
      }
      continue;
    }
    const e = locate('file:' + m.id, m.isMissing);
    if (!e || e.directory) {
      m.isMissing = true;
      continue;
    }
    const place = ensureFolder(path.posix.dirname(e.path));
    m.courseID = place.courseID;
    m.folderID = place.folderID;
    if (e.path !== m.storedPath) {
      const newName = path.posix.basename(e.path);
      if (newName !== path.posix.basename(m.storedPath)) {
        const original = newName.startsWith(m.id + '-') ? newName.slice(m.id.length + 1) : newName;
        if (m.title === path.parse(m.originalName).name) m.title = path.parse(original).name;
        m.originalName = original;
        m.storageName = newName;
      }
      m.storedPath = e.path;
      m.storageDirectory = path.posix.dirname(e.path);
      delete m.customOrder;
    }
    m.size = e.size;
    delete m.isMissing;
  }
  // Like Swift, synchronize only indexed materials; arbitrary unindexed files are retained.
  const coursesByID = new Map(s.courses.map((c) => [c.id, c]));
  for (const t of s.tasks)
    if (!t.archivedAt) {
      const c = t.courseID && coursesByID.get(t.courseID);
      if (c) t.courseNameSnapshot = c.name;
      for (const e of t.exceptions ?? []) {
        const d = e.details as Record<string, unknown> | undefined;
        const course = typeof d?.courseID === 'string' && coursesByID.get(d.courseID);
        if (course && d) d.courseNameSnapshot = course.name;
      }
    }
}
