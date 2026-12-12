import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import { _electron } from 'playwright';
import metadata from '../package.json' with { type: 'json' };
import { DataUpgradeService } from '../electron/services/update/data-upgrade.ts';
import { seed, sizes, warmups, saveSamples, summarize } from './library-benchmark-fixture.mjs';

const desktop = path.resolve(import.meta.dirname, '..');
const count = warmups + saveSamples;

async function benchmark(size) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-ui-bench-')));
  const root = path.join(temp, 'library');
  let app;
  try {
    const id = await seed(root, size);
    // Register the freshly seeded library as new so startup does not copy 10,000 files.
    const profile = path.join(temp, 'app-data');
    await fs.mkdir(profile);
    const upgrades = new DataUpgradeService(profile, metadata.version);
    await upgrades.prepare(root, false);
    await upgrades.complete();
    app = await _electron.launch({
      executablePath: electron,
      args: [desktop],
      cwd: desktop,
      env: { ...process.env, TEACHSHELF_TEST_ROOT: temp, TEACHSHELF_DEV_URL: '' },
    });
    const page = await app.firstWindow({ timeout: 120000 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.sidebar').getByRole('button', { name: '计划', exact: true }).click();
    await page.getByRole('button', { name: '计划列表视图', exact: true }).click();
    const selector = `[data-plan-id="${id}"] .plan-title strong`;
    await page.locator(selector).waitFor();
    assert.equal(await page.locator(selector).innerText(), '学习计划');
    // Let the watcher's initial 500 ms debounce expire, then drain the writer queue.
    await page.waitForTimeout(600);
    const active = await page.evaluate(async () => {
      const snapshot = await window.teachshelf.sync();
      return { root: snapshot.root, size: snapshot.state.materials.length };
    });
    assert.deepEqual(active, { root, size });

    // Time only the real handler, without including Playwright's control channel.
    await app.evaluate(({ ipcMain }) => {
      const key = 'teachshelf:savePlan';
      const original = ipcMain._invokeHandlers.get(key);
      if (!original) throw new Error('Missing savePlan handler');
      globalThis.savePlanTimes = [];
      ipcMain.removeHandler(key);
      ipcMain.handle(key, async (...args) => {
        const start = performance.now();
        const result = await original(...args);
        globalThis.savePlanTimes.push(performance.now() - start);
        return result;
      });
    });
    const totals = await page.evaluate(
      async ({ id, selector, count }) => {
        const samples = [];
        for (let i = 0; i < count; i++) {
          const title = '学习计划 ' + (i % 2);
          const start = performance.now();
          const reply = window.teachshelf.savePlan({ id, title });
          // The changed event can update Vue before the IPC reply reaches the renderer.
          // Stop when both the reply and the first frame with the new title have arrived.
          const visible = new Promise((resolve, reject) => {
            const timeout = setTimeout(
              () => reject(new Error('Plan title did not refresh')),
              30000,
            );
            function check() {
              const el = document.querySelector(selector);
              if (el?.textContent !== title || !el.checkVisibility())
                return requestAnimationFrame(check);
              clearTimeout(timeout);
              resolve();
            }
            requestAnimationFrame(check);
          });
          await Promise.all([reply, visible]);
          samples.push(performance.now() - start);
        }
        return samples;
      },
      { id, selector, count },
    );
    const handler = await app.evaluate(() => globalThis.savePlanTimes);
    assert.equal(handler.length, count);
    assert.deepEqual(errors, []);
    const disk = JSON.parse(await fs.readFile(path.join(root, 'library.json'), 'utf8'));
    assert.equal(disk.tasks[0].title, '学习计划 ' + ((count - 1) % 2));
    assert.equal(disk.materials.length, size);
    // Pair durations before computing percentiles. Each clock measures its own intervals.
    const overhead = totals.map((ms, i) => ms - handler[i]);
    console.log(
      JSON.stringify({
        files: size,
        mainHandler: summarize(handler.slice(warmups)),
        ipcAndUi: summarize(overhead.slice(warmups)),
        total: summarize(totals.slice(warmups)),
      }),
    );
  } finally {
    try {
      await app?.close();
    } finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
}

console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    warmups,
    saveSamples,
  }),
);
for (const size of sizes) await benchmark(size);
