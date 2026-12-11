import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

test('MIT SDK works when copied without host sources or node_modules', async (t) => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-sdk-'));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const sdk = path.join(scratch, 'sdk');
  await fs.cp(new URL('../plugin-sdk/', import.meta.url), sdk, { recursive: true });
  assert.equal(
    JSON.parse(await fs.readFile(path.join(sdk, 'package.json'), 'utf8')).license,
    'MIT',
  );
  execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import { validatePluginManifest, pluginAPIVersion } from './index.ts';
    import './external.ts';
    import { rememberLastImport } from './examples/remember-last-import.ts';
    assert.equal(validatePluginManifest(rememberLastImport.manifest).apiVersion, 1);
    assert.equal(pluginAPIVersion, 2);
    assert.throws(() => validatePluginManifest({...rememberLastImport.manifest, permissions: ['filesystem']}));
    const writes = [];
    const context = { signal: new AbortController().signal, storage: { set: (key, value) => writes.push([key, value]) } };
    await rememberLastImport.activate({ ...context, permissions: [] });
    assert.equal(writes.length, 0);
    await rememberLastImport.activate({ ...context, permissions: ['storage'] });
    assert.equal(writes[0][0], 'lastActivatedAt');
    assert.equal(new Date(writes[0][1]).toISOString(), writes[0][1]);
  `,
    ],
    { cwd: sdk, stdio: 'pipe' },
  );
  await fs.writeFile(
    path.join(sdk, 'timetable.types.ts'),
    `
    import type { ExternalTimetableCourse, ExternalTimetableData } from './external.ts';
    const course: ExternalTimetableCourse = { name: '课程', weeks: [1], week_time: 1, start_time: 2, time_count: 0 };
    const term: ExternalTimetableData = { name: '秋季', courses: [course], warnings: [] };
    // @ts-expect-error teaching periods are numbers
    course.start_time = '2';
    // @ts-expect-error a timetable must supply course rows
    const incomplete: ExternalTimetableData = { name: term.name };
    import type { ExternalPlugin } from './external.ts';
    const plugin: ExternalPlugin = { runAction(input) {
      if (input.target === 'materials') {
        // @ts-expect-error file paths are outside the selection API
        input.items[0].storedPath;
        return input.items.map((file) => file.originalName).join(', ');
      }
      return input.items.map((plan) => plan.status).join(', ');
    } };
    globalThis.teachshellPlugin = plugin;
    // @ts-expect-error actions return plain text
    const invalid: ExternalPlugin = { runAction: () => ({ html: '<b>example</b>' }) };
  `,
  );
  execFileSync(
    process.execPath,
    [
      path.resolve('node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--allowJs',
      '--checkJs',
      '--skipLibCheck',
      '--target',
      'ES2022',
      '--module',
      'ESNext',
      '--moduleResolution',
      'Bundler',
      '--allowImportingTsExtensions',
      'index.ts',
      'external.ts',
      'timetable.types.ts',
      'examples/remember-last-import.ts',
      'examples/selection-summary/plugin.js',
      'examples/external-school/plugin.js',
      'examples/flashcards/plugin.js',
      'examples/study-workbench/plugin.js',
      'examples/plugin-settings-shortcut/plugin.js',
    ],
    { cwd: sdk, stdio: 'inherit' },
  );
});
