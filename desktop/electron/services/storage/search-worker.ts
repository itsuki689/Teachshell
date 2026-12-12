import { parentPort } from 'node:worker_threads';
import { LibrarySearch, type LibraryQuery } from './library-search.ts';

const service = new LibrarySearch();
parentPort!.on('message', async (query: LibraryQuery) => {
  parentPort!.postMessage(await service.search(query));
});
