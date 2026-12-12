import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { app } from 'electron';
import { z } from 'zod';
import { searchKinds, type SearchPage } from '../../../shared/workspace-search.ts';
import type { LibraryQuery } from '../../services/storage/library-search.ts';
import type { SettingsService } from '../../services/storage/settings.ts';
import type { IPCContext } from './context.ts';

// Only start a worker for explicit cross-library requests. Coalesce keystrokes
// behind a cold build and release its in-memory projections when idle.
class SearchWorker {
  private worker?: Worker;
  private idle?: NodeJS.Timeout;
  private pending?: { resolve: (page: SearchPage) => void; reject: (error: Error) => void };

  close() {
    clearTimeout(this.idle);
    this.pending?.reject(new Error('搜索已中止'));
    this.pending = undefined;
    void this.worker?.terminate();
    this.worker = undefined;
  }

  run(query: LibraryQuery) {
    clearTimeout(this.idle);
    if (!this.worker) {
      const worker = new Worker(
        path.join(app.isPackaged ? process.resourcesPath : __dirname, 'search-worker.cjs'),
      );
      this.worker = worker;
      const stop = () => {
        if (this.worker === worker) this.close();
      };
      worker.on('error', stop);
      worker.on('exit', stop);
      worker.on('message', (page: SearchPage) => {
        if (worker !== this.worker) return;
        this.pending?.resolve(page);
        this.pending = undefined;
        this.idle = setTimeout(() => this.close(), 60_000);
      });
    }
    return new Promise<SearchPage>((resolve, reject) => {
      this.pending = { resolve, reject };
      this.worker!.postMessage(query);
    });
  }
}

export function registerSearchIPC(
  { handle, getRepository, mainWindow }: IPCContext,
  settings: SettingsService,
) {
  const worker = new SearchWorker();
  mainWindow.once('closed', () => worker.close());
  let serial = Promise.resolve();
  let generation = 0;
  const id = z.string().uuid();
  handle(
    'searchLibraries',
    z.tuple([
      id,
      z.union([z.literal('all'), id]),
      z
        .object({
          query: z.string().trim().min(1).max(500),
          filter: z.enum(['all', ...searchKinds]),
          offset: z.number().int().nonnegative().safe(),
        })
        .strict(),
    ]),
    (workspace, scope, request) => {
      const key = ++generation;
      const entries = () =>
        settings
          .knownLibraries()
          .filter(
            (item) => item.root !== getRepository().root && (scope === 'all' || scope === item.id),
          );
      const run = async () => {
        const selected = entries();
        const current = () => key === generation && workspace === getRepository().workspaceID;
        if (!current() || !selected.length) throw new Error('资料库已变化，请重试');
        const page = await worker.run({ entries: selected, request });
        if (!current() || JSON.stringify(entries()) !== JSON.stringify(selected))
          throw new Error('资料库已变化，请重试');
        return page;
      };
      const result = serial.then(run);
      serial = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  );
}
