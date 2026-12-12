import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { z } from 'zod';
import { dateMs, swiftNow } from '../../shared/model.ts';
import type { ReminderDispatch, ScheduledReminder } from '../../shared/reminders.ts';
import { safePath } from './filesystem/paths.ts';
import { atomicWrite } from './storage/atomic.ts';

const limit = 30;
const instant = z.union([z.number(), z.string()]).refine((value) => {
  try {
    return Number.isFinite(new Date(dateMs(value)).getTime());
  } catch {
    return false;
  }
});
const receipts = z
  .array(
    z.object({
      id: z.string().uuid(),
      title: z.string().max(200),
      attemptedAt: z.number().refine((value) => instant.safeParse(value).success),
      scheduledAt: instant,
      catchUp: z.boolean(),
      state: z.enum(['requested', 'accepted', 'failed', 'clicked', 'suppressed']),
      reason: z.string().max(300).optional(),
    }),
  )
  .max(limit);

function failureReason(value: unknown) {
  const message = value instanceof Error ? value.message : String(value ?? '');
  return (
    message
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .trim()
      .slice(0, 300) || '系统未提供失败原因'
  );
}

/** Short per-library log in the local profile. Never write to the monitored semester,
 * persist notification bodies, or let an I/O error prevent the notification itself. */
export class ReminderLog {
  private directory: string;
  private writes: Promise<void> = Promise.resolve();
  private failed = new Set<string>();
  constructor(directory: string) {
    this.directory = directory;
  }
  private async read(libraryID: string): Promise<ReminderDispatch[]> {
    const file = await safePath(this.directory, z.string().uuid().parse(libraryID) + '.json', true);
    try {
      return receipts.parse(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
  private save(libraryID: string, row: ReminderDispatch, initial = false) {
    this.writes = this.writes
      .then(async () => {
        const items = await this.read(libraryID);
        const index = items.findIndex((r) => r.id === row.id);
        if (index >= 0) items[index] = row;
        else if (initial) items.unshift(row);
        else return; // A late click must not re-insert an evicted record.
        await fs.mkdir(this.directory, { recursive: true });
        await atomicWrite(
          this.directory,
          libraryID + '.json',
          JSON.stringify(items.slice(0, limit)),
        );
        this.failed.delete(libraryID);
      })
      .catch(() => {
        this.failed.add(libraryID);
      });
  }
  async list(libraryID: string) {
    await this.writes;
    try {
      return {
        history: await this.read(libraryID),
        historyError: this.failed.has(libraryID)
          ? '发送记录未能保存，请检查本机存储空间和权限。'
          : undefined,
      };
    } catch {
      return { history: [], historyError: '本机发送记录无法读取，原文件已保留。' };
    }
  }
  flush() {
    return this.writes;
  }
  begin(libraryID: string, item: ScheduledReminder) {
    const now = swiftNow();
    const row: ReminderDispatch = {
      id: randomUUID(),
      title: item.title.slice(0, 200),
      attemptedAt: now,
      scheduledAt: item.fireAt,
      catchUp: item.deadlineAt != null && dateMs(now) - dateMs(item.fireAt) > 60000,
      state: 'requested',
    };
    this.save(libraryID, row, true);
    return (state: ReminderDispatch['state'], error?: unknown) => {
      this.save(libraryID, {
        ...row,
        state,
        reason: state === 'failed' ? failureReason(error) : undefined,
      });
    };
  }
}

export class NotificationRejected extends Error {}

type Feedback = ReturnType<ReminderLog['begin']>;

/** A successful show() call alone says nothing about display. Wait briefly for
 * the native signal, then retain "requested" if the platform gives no receipt.
 * Events arriving later still update the same row, even after switching libraries. */
export function submitNotification(
  report: Feedback,
  show: (signal: Feedback) => void,
  timeoutMs = 1000,
) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, timeoutMs);
    let terminal = false;
    const signal: Feedback = (state, error) => {
      if (terminal) return;
      terminal = state === 'clicked' || state === 'failed' || state === 'suppressed';
      clearTimeout(timer);
      report(state, error);
      if (state === 'failed') reject(new NotificationRejected(failureReason(error)));
      else resolve();
    };
    try {
      show(signal);
    } catch (error) {
      signal('failed', error);
    }
  });
}
