// SPDX-License-Identifier: MIT
/**
 * Type-only SDK for signed third-party scripts. Bundle implementation code into
 * one ordinary script and assign its implementation to globalThis.teachshellPlugin.
 * The application never loads the package as a Node/npm module.
 */
import type { JsonValue, PluginPermission } from './contracts.ts';
export type { JsonValue } from './contracts.ts';

export interface ExternalPluginContext {
  /** Grants for this activation. Earlier v1 hosts omit this list. */
  readonly permissions?: readonly PluginPermission[];
  /** Aborted when the current plugin session is being stopped. */
  readonly signal: AbortSignal;
  /** Requires the storage grant; values belong only to this plugin and library. */
  readonly storage: {
    get(key: string): Promise<JsonValue | undefined>;
    set(key: string, value: JsonValue): Promise<void>;
    delete(key: string): Promise<void>;
  };
  /** Up to 32 disposers, called in reverse order; storage is unavailable during shutdown. */
  onDispose(dispose: () => void | Promise<void>): void;
}

export interface ExternalTimetablePage {
  /** Sanitized body snapshot from the user's currently authorized school page. */
  readonly html: string;
  readonly url: string;
}

export interface ExternalTimetableCourse {
  name: string;
  weeks: number[];
  /** 1–7 for Monday–Sunday, or 0 for a course without a fixed day. */
  week_time?: number | null;
  /** First teaching period, or 0 for a course without a fixed time. */
  start_time: number;
  /** Offset from the first period. A two-period class uses 1. */
  time_count: number;
  class_number?: string | null;
  teacher?: string | null;
  classroom?: string | null;
  info?: string | null;
  test_time?: string | null;
  test_location?: string | null;
}

export interface ExternalTimetableData {
  name: string;
  courses: ExternalTimetableCourse[];
  warnings?: string[];
}

/** Only the items the user selected for this action, in selection order. */
export type ExternalActionInput =
  | {
      readonly actionID: string;
      readonly target: 'materials';
      readonly items: readonly {
        readonly title: string;
        readonly originalName: string;
        readonly category: string;
        readonly size: number;
      }[];
    }
  | {
      readonly actionID: string;
      readonly target: 'plans';
      readonly items: readonly {
        readonly title: string;
        readonly kind: string;
        readonly courseName: string | null;
        readonly status: 'active' | 'completed' | 'cancelled' | 'archived';
      }[];
    };

export interface ExternalPlanDraft {
  readonly title: string;
  readonly content?: string;
  /** ISO 8601 datetime with a timezone offset. Omit for an unscheduled plan. */
  readonly startsAt?: string;
}
export interface ExternalPageContext {
  readonly pageID: string;
  readonly root: HTMLElement;
  readonly permissions: readonly PluginPermission[];
  readonly signal: AbortSignal;
  readonly storage: ExternalPluginContext['storage'];
  readonly plans: {
    /** Requires plans.create, a user gesture, and native confirmation. False means cancelled. */
    create(draft: ExternalPlanDraft): Promise<boolean>;
  };
}

export interface ExternalPlugin {
  activate?(context: ExternalPluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  /** Open a fresh sandbox document for a declared page. Store persistent data via storage. */
  renderPage?(context: ExternalPageContext): void | Promise<void>;
  /** The host displays the returned plain text. Requires an action declared in the signed manifest. */
  runAction?(input: ExternalActionInput): string | Promise<string>;
  /** Returns a preview only. Import requires the user's separate confirmation. */
  parseTimetable?(
    page: ExternalTimetablePage,
  ): ExternalTimetableData | Promise<ExternalTimetableData>;
}

declare global {
  /** A signed plugin script assigns its implementation before activation. */
  var teachshellPlugin: ExternalPlugin | undefined;
}
