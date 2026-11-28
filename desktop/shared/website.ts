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
}
