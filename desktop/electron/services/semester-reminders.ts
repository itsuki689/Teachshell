import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { LibraryEntry } from '../../shared/api.ts';
import { decodeLibrary, emptyLibrary, type LibraryState } from '../../shared/model.ts';
import type { ScheduledReminder } from '../../shared/reminders.ts';
import { exists, safeExternal } from './filesystem/paths.ts';
import { assertNativeLibrarySettled } from './storage/native-transactions.ts';
import { ReminderRuntime } from './reminders.ts';

export function backgroundSemester(libraries: LibraryEntry[], activeRoot: string) {
  return libraries.find(
    (entry) =>
      entry.kind === 'semester' &&
      entry.currentSemester &&
      !entry.archived &&
      entry.root !== activeRoot,
  );
}

// Never open a Repository in the background. Opening one can migrate files,
// take a writer lock, restore journals or create a missing directory.
async function indexRevision(root: string) {
  await safeExternal(root);
  await assertNativeLibrarySettled(root);
  for (const name of [
    '.desktop-restore.json',
    '.desktop-transaction.json',
    '.desktop-writer.lock',
  ]) {
    if (await exists(path.join(root, name))) throw new Error('当前学期资料库正在使用或需要恢复');
  }
  const marker = await fs.lstat(path.join(root, '.teachshelf-electron.json'));
  const index = await fs.lstat(path.join(root, 'library.json'), { bigint: true });
  if (!marker.isFile() || !index.isFile()) throw new Error('当前学期资料库索引不可用');
  return [index.dev, index.ino, index.size, index.mtimeNs, index.ctimeNs].join(':');
}

async function readDeadlines(root: string, revision: string) {
  const data = JSON.parse(
    await fs.readFile(await safeExternal(path.join(root, 'library.json')), 'utf8'),
  );
  if ((await indexRevision(root)) !== revision) throw new Error('当前学期已变化');
  const { tasks, reminders } = decodeLibrary(data);
  return { ...emptyLibrary(), tasks, reminders };
}

interface Session {
  entry: LibraryEntry;
  runtime: ReminderRuntime;
  source: {
    revision: string;
    reminderState: LibraryState;
  };
  checkedAt: number;
}

/**
 * One read-only projection, solely for the selected semester. It uses the
 * same per-root notification journal as the foreground runtime. Disk probes
 * run independently so a disconnected volume cannot pause local reminders.
 */
export class SemesterReminders {
  private session?: Session;
  private generation = 0;
  private busy?: Promise<void>;
  private failure = '';
  private options: {
    directory: string;
    semester: () => LibraryEntry | undefined;
    supported: () => boolean;
    deliver: (item: ScheduledReminder, library: LibraryEntry) => Promise<void>;
  };
  constructor(options: SemesterReminders['options']) {
    this.options = options;
  }
  get status() {
    const entry = this.options.semester();
    if (!entry) return '';
    if (this.failure || this.session?.runtime.warning)
      return `当前学期「${entry.name}」暂时无法检查，请确认资料库在线且未被占用`;
    if (this.session?.entry.id !== entry.id) return `正在检查当前学期「${entry.name}」`;
    if (
      (this.session.source.reminderState.reminders as { enabled?: boolean } | undefined)
        ?.enabled === false
    )
      return `当前学期「${entry.name}」已关闭提醒`;
    return `同时检查当前学期「${entry.name}」的截止提醒`;
  }
  tick(now = Date.now()) {
    if (this.busy) return this.busy;
    const generation = this.generation;
    const check = this.check(now, generation)
      .catch((error) => {
        if (this.generation === generation) this.failure = String(error);
      })
      .finally(() => {
        if (this.busy === check) this.busy = undefined;
      });
    this.busy = check;
    return check;
  }
  private async check(now: number, generation: number) {
    const selected = this.options.semester();
    if (!selected || !this.options.supported()) {
      if (this.session || this.failure) await this.suspend();
      return;
    }
    const entry = { ...selected };
    const current = () => {
      const live = this.options.semester();
      return this.generation === generation && live?.id === entry.id && live.root === entry.root;
    };
    let session = this.session;
    if (!session || session.entry.id !== entry.id || session.entry.root !== entry.root) {
      await session?.runtime.stop();
      if (!current()) return;
      const source = {
        root: entry.root,
        workspaceID: randomUUID(),
        revision: '',
        reminderState: emptyLibrary(),
      };
      const runtime = new ReminderRuntime({
        directory: this.options.directory,
        deadlinesOnly: true,
        repository: () => source,
        supported: this.options.supported,
        canRun: current,
        deliver: async (item) => {
          // Recheck even on a cached tick. A completed or moved task must never
          // notify from an old snapshot, and offline volumes must not consume it.
          if ((await indexRevision(entry.root)) !== source.revision || !current()) {
            throw new Error('当前学期已变化');
          }
          await this.options.deliver(item, this.options.semester()!);
        },
      });
      session = this.session = { entry, runtime, source, checkedAt: -Infinity };
    }
    if (now < session.checkedAt || now - session.checkedAt >= 15000) {
      session.checkedAt = now;
      const revision = await indexRevision(entry.root);
      if (!current()) return;
      if (session.source.revision !== revision) {
        const state = await readDeadlines(entry.root, revision);
        if (!current()) return;
        session.source.reminderState = state;
        session.source.revision = revision;
      }
      this.failure = '';
    }
    if (!this.failure && session.source.revision && current()) await session.runtime.tick(now);
  }
  /** Invalidate outstanding reads before the foreground runtime changes roots. */
  async suspend() {
    this.generation++;
    const session = this.session;
    this.busy = undefined;
    this.session = undefined;
    this.failure = '';
    await session?.runtime.stop();
  }
}
