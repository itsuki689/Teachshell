import path from 'node:path';
import type { Course, LibraryState, Material, MaterialFolder } from '../../../../shared/model.ts';
import { iso, type Args } from './values.ts';

export function subtree(s: LibraryState, id: string): Set<string> {
  const ids = new Set([id]);
  let previous = 0;
  while (previous !== ids.size) {
    previous = ids.size;
    for (const f of s.materialFolders) if (f.parentID && ids.has(f.parentID)) ids.add(f.id);
  }
  return ids;
}
function folderPath(s: LibraryState, id?: string): string {
  const names: string[] = [],
    seen = new Set<string>();
  while (id) {
    if (seen.has(id)) throw new Error('文件夹循环');
    seen.add(id);
    const f = s.materialFolders.find((f) => f.id === id);
    if (!f) break;
    names.unshift(f.name);
    id = f.parentID;
  }
  return names.join('/');
}
function fileType(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  for (const [title, extensions] of Object.entries({
    PDF: ['pdf'],
    文档: ['doc', 'docx', 'pages', 'rtf', 'txt', 'md'],
    演示文稿: ['ppt', 'pptx', 'key'],
    表格: ['xls', 'xlsx', 'csv', 'numbers'],
    图片: ['jpg', 'jpeg', 'png', 'heic', 'gif', 'webp', 'tiff', 'svg'],
    视频: ['mp4', 'mov', 'm4v', 'mkv'],
    音频: ['mp3', 'm4a', 'wav', 'aac', 'flac'],
    压缩包: ['zip', 'rar', '7z', 'tar', 'gz'],
  }))
    if (extensions.includes(ext)) return title;
  return ext.toUpperCase() || '文件';
}
export function courseDTO(s: LibraryState, c: Course) {
  return {
    id: c.id,
    name: c.name,
    semester: c.semester,
    teacher: c.teacher,
    color_hex: c.colorHex,
    archived: c.isArchived,
    missing: c.isMissing === true,
    material_count: s.materials.filter((m) => m.courseID === c.id).length,
    folder_count: s.materialFolders.filter((f) => f.courseID === c.id).length,
  };
}
export function folderDTO(s: LibraryState, f: MaterialFolder) {
  const ids = subtree(s, f.id);
  return {
    id: f.id,
    name: f.name,
    course_id: f.courseID ?? null,
    parent_id: f.parentID ?? null,
    color_hex: f.colorHex ?? null,
    missing: f.isMissing === true,
    path: folderPath(s, f.id),
    material_count: s.materials.filter((m) => m.folderID === f.id).length,
    recursive_material_count: s.materials.filter((m) => m.folderID && ids.has(m.folderID)).length,
  };
}
export function materialDTO(s: LibraryState, m: Material, full = false): Args {
  const dto: Args = {
    id: m.id,
    title: m.title,
    original_name: m.originalName,
    filename: m.isManaged ? path.posix.basename(m.storedPath) : m.originalName,
    course_id: m.courseID ?? null,
    folder_id: m.folderID ?? null,
    folder_path: folderPath(s, m.folderID),
    category: m.category,
    tags: m.tags,
    favorite: m.isFavorite,
    managed: m.isManaged,
    missing: m.isMissing === true,
    size_bytes: m.size,
    file_type: fileType(m.originalName),
  };
  if (full) {
    dto.notes = m.notes;
    dto.added_at = iso(m.addedAt);
  }
  return dto;
}
