import { assertID } from '../../../shared/model.ts';
import type { LibraryState, SwiftDate } from '../../../shared/model.ts';

/** Read legacy connection metadata only, for offline material version recovery. */
export interface TeachingDeadlineChange {
  date?: SwiftDate;
  allDay: boolean;
  text: string;
}
export interface TeachingItemLink {
  id: string;
  localID?: string;
  title: string;
  content: string;
  digest: string;
  folderID?: string;
  remoteDeadline?: SwiftDate;
  appliedDeadline?: SwiftDate;
  remoteDeadlineIsAllDay?: boolean;
  appliedDeadlineIsAllDay?: boolean;
  pendingDeadline?: TeachingDeadlineChange;
  ignored: boolean;
  submitted: boolean;
  [key: string]: unknown;
}
export interface TeachingSyncMessage {
  id: string;
  text: string;
  isIssue: boolean;
}
export interface TeachingConnection {
  id: string;
  courseID: string;
  remoteCourseID: string;
  remoteTitle: string;
  accountID: string;
  timeZone: string;
  includeMaterials: boolean;
  includeAssignments: boolean;
  includeExperiments: boolean;
  includeHistory: boolean;
  lastSyncAt?: SwiftDate;
  messages: TeachingSyncMessage[];
  items: TeachingItemLink[];
  folders: { key: string; localID?: string; [key: string]: unknown }[];
  [key: string]: unknown;
}
function validZone(value: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}
export function teachingConnections(state: LibraryState): TeachingConnection[] {
  return state.teachingConnections.map(
    (raw) =>
      ({
        timeZone: 'Asia/Shanghai',
        includeMaterials: true,
        includeAssignments: true,
        includeExperiments: true,
        includeHistory: false,
        messages: [],
        items: [],
        folders: [],
        ...structuredClone(raw),
      }) as unknown as TeachingConnection,
  );
}
export function validateTeachingConnections(state: LibraryState) {
  const connections = teachingConnections(state),
    ids = new Set<string>(),
    identities = new Set<string>();
  if (connections.length > 500) throw new Error('教学网站连接数量异常');
  for (const c of connections) {
    assertID(c.id);
    assertID(c.courseID);
    if (
      ids.has(c.id.toUpperCase()) ||
      !state.courses.some((course) => course.id === c.courseID) ||
      !/^\d{1,16}$/.test(c.remoteCourseID) ||
      !/^\d{1,64}$/.test(c.accountID) ||
      !c.remoteTitle ||
      c.remoteTitle.length > 1000 ||
      !validZone(c.timeZone) ||
      c.items.length > 50000 ||
      c.folders.length > 10000 ||
      c.messages.length > 300 ||
      new Set(c.items.map((i) => i.id)).size !== c.items.length ||
      new Set(c.folders.map((f) => f.key)).size !== c.folders.length ||
      identities.has(c.accountID + ':' + c.remoteCourseID)
    )
      throw new Error('教学网站连接无效或来源重复');
    for (const flag of [
      'includeMaterials',
      'includeAssignments',
      'includeExperiments',
      'includeHistory',
    ] as const)
      if (typeof c[flag] !== 'boolean') throw new Error('网站同步开关无效');
    ids.add(c.id.toUpperCase());
    identities.add(c.accountID + ':' + c.remoteCourseID);
  }
}
