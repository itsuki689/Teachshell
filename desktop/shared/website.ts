export type WebsiteKind = 'teaching' | 'timetable';

/** Public metadata only: renderer code cannot register domains or executable parsers. */
export interface WebsiteAdapterInfo {
  id: string;
  kind: WebsiteKind;
  name: string;
  entryURL: string;
  description: string;
  notice: string;
  canRememberLogin: boolean;
  canOpen?: boolean;
  /** Runtime generation only; previews cannot survive a recreated plugin session. */
  sessionRevision?: number;
  canReadTimetable?: boolean;
  canImportTimetable?: boolean;
  issue?: string;
}
