import { WebsiteAdapterRegistry } from './registry.ts';
import { njuTeaching, njuTimetable } from './nju.ts';

/** Add reviewed built-in definitions here; browser, IPC and UI use the same registry. */
export const websiteAdapters = new WebsiteAdapterRegistry([njuTeaching, njuTimetable]);
export const loginAdapterID = njuTeaching.id;
