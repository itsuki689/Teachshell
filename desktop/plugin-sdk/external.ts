// SPDX-License-Identifier: MIT
/**
 * Type-only SDK for signed third-party scripts. Bundle implementation code into
 * one ordinary script and assign its implementation to globalThis.teachshellPlugin.
 * The application never loads the package as a Node/npm module.
 */
import type { JsonValue } from './contracts.ts';
export type { JsonValue } from './contracts.ts';

export interface ExternalPluginContext {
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

/** Must follow the host's existing timetable JSON format; the host validates it. */
export type ExternalTimetableData = { [key: string]: JsonValue };

export interface ExternalPlugin {
  activate?(context: ExternalPluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  /** Returns a preview only. Import requires the user's separate confirmation. */
  parseTimetable?(
    page: ExternalTimetablePage,
  ): ExternalTimetableData | Promise<ExternalTimetableData>;
}
