import { setTimeout, clearTimeout } from 'node:timers';
import type { LibraryEntry } from '../../../shared/api.ts';
import {
  buildSearchIndex,
  searchIndexes,
  type SearchIndex,
  type SearchRequest,
} from '../../../shared/workspace-search.ts';
import { libraryIndexRevision, readLibraryIndex } from './read-only-library.ts';

export interface LibraryQuery {
  entries: LibraryEntry[];
  request: SearchRequest;
}

// Each query rechecks the marker, transactions, lock and file identity, even on a cache hit.
export class LibrarySearch {
  private cache = new Map<string, { revision: string; index: SearchIndex }>();

  private async load(root: string) {
    const revision = await libraryIndexRevision(root);
    const cached = this.cache.get(root);
    if (cached?.revision === revision) return cached;
    const index = buildSearchIndex(await readLibraryIndex(root, revision));
    return { revision, index };
  }

  async search({ entries, request }: LibraryQuery) {
    const roots = new Set(entries.map((entry) => entry.root));
    for (const root of this.cache.keys()) if (!roots.has(root)) this.cache.delete(root);
    const results = await Promise.all(
      entries.map(async ({ id, root }) => {
        let timer: NodeJS.Timeout | undefined;
        try {
          const loaded = await Promise.race([
            this.load(root),
            new Promise<undefined>((resolve) => {
              timer = setTimeout(() => resolve(undefined), 2500);
            }),
          ]);
          if (loaded) {
            // Timed out disk probes must not repopulate a dropped cache entry.
            this.cache.set(root, loaded);
            return { libraryID: id, index: loaded.index };
          }
        } catch {
          // A disconnected, busy or malformed library must not mask healthy results.
        } finally {
          clearTimeout(timer);
        }
        this.cache.delete(root);
      }),
    );
    const page = searchIndexes(
      results.filter((v) => v !== undefined),
      request,
    );
    page.unavailable = entries.filter((_, i) => !results[i]).map((entry) => entry.id);
    return page;
  }
}
