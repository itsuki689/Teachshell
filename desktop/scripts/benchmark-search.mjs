// node --experimental-strip-types scripts/benchmark-search.mjs [--ui]
// UI mode requires a current desktop build. Time in the renderer, not over Playwright.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { summarize } from './library-benchmark-fixture.mjs';
import { Repository } from '../electron/services/storage/repository.ts';
import { LibrarySearch } from '../electron/services/storage/library-search.ts';
import {
  buildSearchIndex,
  searchIndexes,
  pageSize,
  previewSize,
} from '../shared/workspace-search.ts';

const size = 10000;
const warmups = 3;
const samples = 20;
const stride = 250;
const matchCount = size / stride;
const broad = { query: '讲义', filter: 'all', offset: 0 };
const mixed = { query: '线性代数 OPTIMIZER', filter: 'all', offset: 0 };
const secondPage = { ...mixed, filter: 'material', offset: pageSize };
const queries = { mixed, broad, secondPage };
const ms = (start) => +(performance.now() - start).toFixed(3);
const id = (n) => '31C8D7AE-9188-4CD3-B8C1-' + String(n).padStart(12, '0');

// Only metadata is searched. Use references inside the disposable test root so
// 30,000 file writes and thumbnail generation never affect the benchmark.
async function seed(entry, n) {
  const repo = await Repository.open(entry.root, { create: true });
  let state;
  try {
    await repo.createCourse({ name: '线性代数' });
    const courseID = repo.state.courses[0].id;
    for (const kind of ['作业', '复习'])
      await repo.savePlan({
        title: kind + '提纲',
        kind,
        courseID,
        startsAt: '2026-12-01T09:00:00+08:00',
      });
    state = repo.state;
    state.materials = Array.from({ length: size }, (_, i) => {
      // Scramble insertion order without changing the repeatable sorted output.
      const number = (i * 7919) % size;
      const title = '讲义-' + String(number).padStart(5, '0');
      const originalName = title + '.pdf';
      const file = path.join(entry.root, 'references', originalName);
      return {
        id: id((n + 1) * size + number),
        courseID,
        title,
        originalName,
        sourcePath: file,
        storedPath: file,
        isManaged: false,
        category: '课件',
        tags: number % stride === 0 ? 'optimizer' : '代数',
        notes: 'Matrix computations and examples',
        isFavorite: false,
        size: 100,
        addedAt: '2026-09-01T08:00:00+08:00',
      };
    });
  } finally {
    await repo.close();
  }
  await fs.writeFile(path.join(entry.root, 'library.json'), JSON.stringify(state));
  return state;
}

function verify(page, request, libraries) {
  assert.deepEqual(page.unavailable, []);
  const perLibrary = request.query === broad.query ? size : matchCount;
  const limit = request.filter === 'all' ? previewSize : pageSize;
  assert.equal(page.counts.material, perLibrary * libraries.length);
  assert.equal(page.hits.length, Math.min(limit, perLibrary * libraries.length - request.offset));
  for (const [i, hit] of page.hits.entries()) {
    const rank = request.offset + i;
    const value = (rank % perLibrary) * (perLibrary === size ? 1 : stride);
    assert.equal(hit.libraryID, libraries[Math.floor(rank / perLibrary)]);
    assert.equal(hit.title, '讲义-' + String(value).padStart(5, '0'));
  }
}

function stats(values) {
  const { medianMs, p95Ms } = summarize(values);
  return { p50Ms: medianMs, p95Ms };
}
async function measure(run, request, libraries) {
  const times = [];
  for (let i = 0; i < warmups + samples; i++) {
    const start = performance.now();
    const result = run(request);
    const page = result instanceof Promise ? await result : result;
    const elapsed = performance.now() - start;
    verify(page, request, libraries);
    if (i >= warmups) times.push(elapsed);
  }
  return stats(times);
}
async function benchmark(states, entries) {
  const others = entries.slice(1);
  const ids = others.map((entry) => entry.id);
  const service = new LibrarySearch();
  const remote = (request) => service.search({ entries: others, request });
  const start = performance.now();
  const local = [{ index: buildSearchIndex(states[0]) }];
  const currentIndexMs = ms(start);
  const bgStart = performance.now();
  const first = await remote(mixed);
  const backgroundFirstQueryMs = ms(bgStart);
  verify(first, mixed, ids);
  console.log(JSON.stringify({ cold: { currentIndexMs, backgroundFirstQueryMs } }));
  const combined = [
    ...local,
    ...others.map((e, i) => ({ index: buildSearchIndex(states[i + 1]), libraryID: e.id })),
  ];
  for (const [name, request] of Object.entries(queries)) {
    console.log(
      JSON.stringify({
        name,
        request,
        currentInMemory: await measure((r) => searchIndexes(local, r), request, [undefined]),
        threeInMemory: await measure((r) => searchIndexes(combined, r), request, [
          undefined,
          ...ids,
        ]),
        twoBackgroundWithFileChecks: await measure(remote, request, ids),
      }),
    );
  }
}

async function benchmarkUI(temp, entries) {
  const { default: electron } = await import('electron');
  const { _electron } = await import('playwright');
  const desktop = path.resolve(import.meta.dirname, '..');
  const profile = path.join(temp, 'app-data');
  await fs.mkdir(profile);
  await fs.writeFile(
    path.join(profile, 'desktop-settings.json'),
    JSON.stringify({
      libraryPath: entries[0].root,
      libraries: entries,
    }),
  );
  const app = await _electron.launch({
    executablePath: electron,
    args: [desktop],
    cwd: desktop,
    env: { ...process.env, TEACHSHELF_TEST_ROOT: temp, TEACHSHELF_DEV_URL: '' },
  });
  try {
    const page = await app.firstWindow({ timeout: 60000 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.today-workspace').waitFor();
    await page.waitForFunction(() =>
      document.querySelector('.library-label')?.textContent.includes('测试库 1'),
    );
    // Allow watcher registration and its first scan to settle before typing.
    await page.waitForTimeout(600);
    assert.equal(
      await page.evaluate(async () => (await window.teachshelf.sync()).state.materials.length),
      size,
    );
    const { cold, ...groups } = await page.evaluate(
      async ({
        mixed,
        broad,
        size,
        matchCount,
        stride,
        pageSize,
        previewSize,
        warmups,
        samples,
      }) => {
        const root = document.querySelector('.workspace-search');
        const input = root.querySelector('input');
        input.focus();
        const change = (label, value) => {
          const control = root.querySelector('select[aria-label="' + label + '"]');
          control.value = value;
          control.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const type = (query) => {
          input.value = query;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        // Time through the first frame with the final result count, including
        // debounce, worker dispatch, IPC and Vue updates. Verify rows afterwards.
        async function timed(action, total, count, last = undefined) {
          const start = performance.now();
          action();
          for (;;) {
            await new Promise(requestAnimationFrame);
            const status = root.querySelector('[role="status"]')?.textContent.trim();
            if (input.getAttribute('aria-busy') === 'false' && status === total + ' 项') {
              const rows = root.querySelectorAll('[role="option"]');
              if (
                rows.length === count &&
                rows[0].checkVisibility() &&
                (!last || rows[count - 1].getAttribute('aria-label').endsWith(last))
              ) {
                return performance.now() - start;
              }
            }
            const warning = root.querySelector('.search-warning')?.textContent;
            if (warning || performance.now() - start > 10000)
              throw new Error(
                warning || 'Expected ' + total + ' hits and ' + count + ' rows; got ' + status,
              );
          }
        }
        const cold = {
          currentInputMs: await timed(() => type(mixed.query), matchCount, previewSize),
          allScopeMs: await timed(() => change('搜索范围', 'all'), matchCount * 3, previewSize),
        };
        const groups = {};
        for (const scope of ['current', 'all']) {
          const libraries = scope === 'all' ? 3 : 1;
          const expected = matchCount * libraries;
          const group = { mixed: [], broad: [], secondPage: [] };
          await timed(() => change('搜索范围', scope), expected, previewSize);
          for (let i = 0; i < warmups + samples; i++) {
            const common = await timed(() => type(broad.query), size * libraries, previewSize);
            const multi = await timed(() => type(mixed.query), expected, previewSize);
            await timed(() => change('结果类型', 'material'), expected, pageSize);
            const count = Math.min(pageSize, expected - pageSize);
            const paged = await timed(
              () => root.querySelector('[aria-label="下一页"]').click(),
              expected,
              count,
              scope === 'all' ? '测试库 2' : undefined,
            );
            const firstTitle = root.querySelector('[role="option"] strong')?.textContent;
            if (firstTitle !== '讲义-' + String(pageSize * stride).padStart(5, '0'))
              throw new Error('Wrong page boundary: ' + firstTitle);
            if (i >= warmups) {
              group.broad.push(common);
              group.mixed.push(multi);
              group.secondPage.push(paged);
            }
            await timed(() => change('结果类型', 'all'), expected, previewSize);
          }
          groups[scope] = group;
        }
        return { cold, ...groups };
      },
      { mixed, broad, size, matchCount, stride, pageSize, previewSize, warmups, samples },
    );
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ uiCold: cold }));
    for (const [scope, group] of Object.entries(groups))
      console.log(
        JSON.stringify({
          uiScope: scope,
          ...Object.fromEntries(
            Object.entries(group).map(([name, values]) => [name, stats(values)]),
          ),
        }),
      );
  } finally {
    await app.close();
  }
}

const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-search-')));
try {
  const entries = [0, 1, 2].map((i) => ({
    id: id(i + 1),
    root: path.join(temp, 'library-' + i),
    kind: 'semester',
    name: '测试库 ' + (i + 1),
  }));
  console.log(
    JSON.stringify({
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      materialRecordsPerLibrary: size,
      libraries: entries.length,
      warmups,
      samples,
      pageSize,
      previewSize,
    }),
  );
  const states = await Promise.all(entries.map(seed));
  if (process.argv.includes('--ui')) await benchmarkUI(temp, entries);
  else await benchmark(states, entries);
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
