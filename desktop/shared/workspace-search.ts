import { assignmentLabels, assignmentStatus } from './assignments.ts';
import { dateMs, type LibraryState, type SwiftDate } from './model.ts';
import { shanghaiDayKey } from './timetable.ts';

export const searchKinds = ['course', 'material', 'assignment', 'plan'] as const;
export type SearchKind = (typeof searchKinds)[number];
export interface SearchRequest {
  query: string;
  filter: SearchKind | 'all';
  offset: number;
}
export interface WorkspaceSearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  detail: string;
  color: string;
  // Missing only for a result from the active renderer snapshot.
  libraryID?: string;
}
export interface SearchPage {
  hits: WorkspaceSearchResult[];
  counts: Record<SearchKind, number>;
  unavailable: string[];
}
export const previewSize = 6;
export const pageSize = 30;

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const normalize = (text: string) => text.normalize('NFC').toLowerCase();
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function when(time: SwiftDate, allDay?: boolean) {
  return shanghaiDayKey(time) + (allDay ? '' : ' ' + clock.format(dateMs(time)));
}
const join = (parts: unknown[]) => parts.filter((p) => typeof p === 'string' && p).join(' · ');

interface Row {
  title: string;
  text: string;
  result: WorkspaceSearchResult;
}
export type SearchIndex = Row[];

// Keep only a projection, never the live library, chat, file paths or file contents.
export function buildSearchIndex(state: LibraryState): SearchIndex {
  const rows: Row[] = [];
  const courses = new Map(state.courses.map((course) => [course.id, course]));
  function add(result: WorkspaceSearchResult, ...extra: unknown[]) {
    const title = normalize(result.title);
    rows.push({ title, text: title + ' ' + normalize(join([result.detail, ...extra])), result });
  }
  for (const c of state.courses)
    add({
      kind: 'course',
      id: c.id,
      title: c.name,
      detail: join([c.semester, c.teacher, c.isArchived && '已归档']),
      color: c.colorHex,
    });
  for (const m of state.materials) {
    const course = courses.get(m.courseID ?? '');
    add(
      {
        kind: 'material',
        id: m.id,
        title: m.title,
        detail: join([
          course?.name ?? '未分类',
          m.category,
          m.originalName.split('.').at(-1)?.toUpperCase(),
        ]),
        color: course?.colorHex ?? state.accentColor,
      },
      m.originalName,
      m.tags,
      m.notes,
    );
  }
  for (const t of state.tasks) {
    const course = courses.get(t.courseID ?? '');
    const assignment = t.kind === '作业';
    const status =
      t.archivedAt != null
        ? '已归档'
        : t.cancelledAt != null
          ? '已取消'
          : t.repeatRule
            ? '重复计划'
            : assignment
              ? assignmentLabels[assignmentStatus(t)]
              : t.completedAt != null
                ? '已完成'
                : '';
    const date =
      t.deadline != null
        ? (t.repeatRule ? '首次截止 ' : '截止 ') +
          when(t.deadline, t.deadlineIsAllDay ?? t.isAllDay)
        : when(t.startsAt, t.isAllDay);
    add(
      {
        kind: assignment ? 'assignment' : 'plan',
        id: t.id,
        title: t.title,
        detail: join([status, date, course?.name, !assignment && t.kind]),
        color:
          typeof t.colorHex === 'string' ? t.colorHex : (course?.colorHex ?? state.accentColor),
      },
      t.kind,
      t.content,
      t.location,
      shanghaiDayKey(t.startsAt),
    );
  }
  return rows.sort(
    (a, b) => collator.compare(a.title, b.title) || a.result.id.localeCompare(b.result.id),
  );
}

export function emptyPage(): SearchPage {
  return { hits: [], counts: { course: 0, material: 0, assignment: 0, plan: 0 }, unavailable: [] };
}

// Catalog order, exact titles before partial matches within each library.
// Count everything, but keep IPC payloads and rendered rows bounded even for one-letter queries.
export function searchIndexes(
  sources: { libraryID?: string; index: SearchIndex }[],
  request: SearchRequest,
): SearchPage {
  const page = emptyPage();
  const query = normalize(request.query.trim());
  if (!query) return page;
  const words = query.split(/\s+/);
  const all = request.filter === 'all';
  const offset = all ? 0 : request.offset;
  const limit = all ? previewSize : pageSize;
  for (const { index, libraryID } of sources) {
    for (const exact of [true, false]) {
      for (const { title, text, result } of index) {
        if (!all && result.kind !== request.filter) continue;
        if (exact !== (title === query) || (!exact && !words.every((word) => text.includes(word))))
          continue;
        const n = page.counts[result.kind]++;
        if (n >= offset && n < offset + limit)
          page.hits.push(libraryID ? { ...result, libraryID } : result);
      }
    }
  }
  return page;
}
