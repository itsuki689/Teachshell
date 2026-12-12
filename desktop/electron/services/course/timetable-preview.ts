import { isDeepStrictEqual } from 'node:util';
import type { LibraryState, SwiftDate } from '../../../shared/model.ts';
import { endSection, isActualOccurrence, isScheduled } from '../../../shared/timetable.ts';
import type { TimetableMeeting } from '../../../shared/timetable.ts';
import { importUndergraduateTimetable, readTimetableTerms } from './timetable.ts';

function short(value: string, limit: number) {
  const text = value.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}

function slot(m: TimetableMeeting) {
  return isScheduled(m)
    ? `周${'一二三四五六日'[m.weekday! - 1]}第${m.startSection}${m.sectionCount > 1 ? '–' + endSection(m) : ''}节`
    : '自由时间';
}

function describe(m: TimetableMeeting, next?: TimetableMeeting) {
  const description = `${short(m.title, 18)} ${slot(m)}`;
  if (!next) return description;
  const changes = [];
  if (slot(m) !== slot(next)) changes.push('→ ' + slot(next));
  if (m.startMinuteOverride != null) changes.push('重置自定时间');
  if (!isDeepStrictEqual(m.weeks, next.weeks)) changes.push('周次变更');
  if (m.classroom !== next.classroom) changes.push('教室变更');
  return description + ' ' + (changes.join('、') || '课程信息变更');
}

function compareMeetings(before: TimetableMeeting[], after: TimetableMeeting[]) {
  const removed = new Set(before);
  const added = new Set(after);
  const changed = new Map<TimetableMeeting, TimetableMeeting>();
  // Exact sessions keep their ID. An otherwise identical reimport can still
  // clear manual start/end times. Only pair unmatched rows when unambiguous.
  function pair(key: (m: TimetableMeeting) => string | undefined) {
    function unique(rows: Set<TimetableMeeting>) {
      const index = new Map<string, TimetableMeeting | null>();
      for (const row of rows) {
        const id = key(row);
        if (id) index.set(id, index.has(id) ? null : row);
      }
      return index;
    }
    const next = unique(added);
    for (const [id, old] of unique(removed)) {
      const row = next.get(id);
      if (!old || !row) continue;
      removed.delete(old);
      added.delete(row);
      if (!isDeepStrictEqual(old, row)) changed.set(old, row);
    }
  }
  pair((m) => m.id);
  pair((m) => m.courseID && [m.courseID, m.weekday, m.startSection, m.sectionCount].join('/'));
  pair((m) => m.courseID);
  return { removed: [...removed], changed, added: [...added] };
}

/** Use the actual importer on isolated course data so validation, deduplication
 * and remapping match the subsequent transaction. No files or IDs are persisted. */
export function previewTimetableImport(state: LibraryState, data: unknown) {
  const terms = readTimetableTerms(state);
  const trial = { ...state, courses: structuredClone(state.courses), timetableTerms: terms };
  const summary = importUndergraduateTimetable(trial, data);
  const term = trial.timetableTerms.find((t) => t.id === summary.termID)!;
  const previous = terms.find((t) => t.id === term.id && t.semesterTemplate !== true);
  const { removed, changed, added } = compareMeetings(previous?.meetings ?? [], term.meetings);
  const meetings = new Map(term.meetings.map((m) => [m.id, m]));
  function unmatched(id: string, date: SwiftDate) {
    const meeting = meetings.get(id);
    return !meeting || !isActualOccurrence(meeting, term, date);
  }
  const cancellations = term.cancellations.filter((c) => unmatched(c.meetingID, c.date)).length;
  const moves = term.reschedules.filter((r) => unmatched(r.meetingID, r.originalDate)).length;
  const message = previous
    ? `替换「${short(term.name, 48)}」的上课时段？`
    : `导入「${short(term.name, 48)}」课表？`;
  const lines = [
    `导入后共 ${term.meetings.length} 个时段，将新建 ${summary.coursesCreated} 门课程。`,
  ];
  if (previous) {
    lines.push(
      `移除 ${removed.length} 个时段，调整 ${changed.size} 个，新增 ${added.length} 个。`,
      `保留 ${term.cancellations.length} 条停课、${term.reschedules.length} 条调课记录。`,
    );
    if (cancellations || moves)
      lines.push(`其中 ${cancellations} 条停课、${moves} 条调课无法匹配原课次，请在导入后核对。`);
  }
  function examples(label: string, rows: TimetableMeeting[]) {
    if (!rows.length) return;
    const names = rows
      .slice(0, 2)
      .map((row) => describe(row, changed.get(row)))
      .join('、');
    lines.push(`${label}　${names}${rows.length > 2 ? ' 等' : ''}`);
  }
  examples('移除', removed);
  examples('调整', [...changed.keys()]);
  examples('新增', added);
  if (!isDeepStrictEqual(previous, term)) {
    lines.push(
      '本次运行中，在下次修改课表前可点“撤销上次课表修改”。撤销只还原课表，保留课程目录、资料和计划。',
    );
    if (term.weekOneMonday == null) lines.push('如需撤销导入，请先取消随后打开的学期设置。');
  }
  const warnings = (data as { warnings?: string[] }).warnings;
  if (warnings?.length)
    lines.push(`文件提示（共 ${warnings.length} 条）　${short(warnings[0], 72)}`);
  return { message, detail: lines.join('\n'), replacing: !!previous };
}
