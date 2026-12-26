import { parentPort } from 'node:worker_threads';
import { LibrarySearch, type LibraryQuery } from './library-search.ts';

const service = new LibrarySearch();
parentPort!.on('message', (query: LibraryQuery) => {
  service
    .search(query)
    .then((page) => parentPort!.postMessage(page))
    // Exit so the parent rejects the pending query and starts a fresh worker next time.
    .catch(() => process.exit(1));
});
