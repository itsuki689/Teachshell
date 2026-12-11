import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validatePluginManifest } from '../plugin-sdk/index.ts';
import shortcut from '../plugin-sdk/examples/plugin-settings-shortcut/manifest.json' with { type: 'json' };
import {
  PluginPackageStore,
  verifyPluginPackageFile,
} from '../electron/services/plugins/packages.ts';

const palette = { background: '#FFFFFF', surface: '#EFEFEF', text: '#151515', accent: '#116699' };
const workbench = {
  id: 'workbench-test',
  name: '示范',
  description: '示范工作台',
  version: '1.0.0',
  apiVersion: 2,
  permissions: ['ui.pages', 'ui.theme', 'ui.motion', 'ui.layout', 'plans.create'],
  allowedHosts: [],
  pages: [{ id: 'cards', title: '复习卡片' }],
  theme: { light: palette, dark: palette, radius: 12 },
  motion: { duration: 160, easing: 'ease-out' },
  layout: { navigation: 'top', primary: 'timetable', secondary: 'plans', tertiary: 'page:cards' },
};
test('v2 manifest validates and freezes only the declared contributions', () => {
  const checked = validatePluginManifest(workbench);
  assert.deepEqual(checked, workbench);
  for (const field of [
    checked,
    checked.pages,
    checked.pages![0],
    checked.theme,
    checked.theme?.dark,
    checked.motion,
    checked.layout,
  ])
    assert.ok(Object.isFrozen(field));
  assert.ok(!Object.hasOwn(checked, 'actions'));
  const layoutOnly = { ...workbench, pages: undefined, permissions: ['ui.layout'] };
  const { pages: _pages, theme: _theme, motion: _motion, ...rest } = layoutOnly;
  assert.equal(
    validatePluginManifest({
      ...rest,
      layout: { navigation: 'left', primary: 'page:other-plugin/cards' },
    }).layout?.primary,
    'page:other-plugin/cards',
  );
});
test('unknown versions and invalid workbench declarations fail before activation', () => {
  for (const patch of [
    { apiVersion: 1 },
    { apiVersion: 3 },
    { permissions: ['ui.pages'] },
    { permissions: [] },
    { pages: [] },
    { pages: Array(13).fill(workbench.pages[0]) },
    { pages: [...workbench.pages, ...workbench.pages] },
    { pages: [{ id: 'bad/id', title: 'Bad' }] },
    { pages: [{ id: 'ok', title: ' ' }] },
    { pages: [{ id: 'ok', title: 'OK', other: true }] },
    { theme: { light: palette } },
    { theme: { ...workbench.theme, radius: -1 } },
    { theme: { ...workbench.theme, light: { ...palette, text: 'initial' } } },
    { motion: { duration: 1201, easing: 'linear' } },
    { motion: { duration: 0, easing: 'bogus' } },
    { layout: { navigation: 'right', primary: 'plans' } },
    { layout: { navigation: 'top', primary: 'page:missing' } },
    { layout: { navigation: 'top', primary: 'page:workbench-test/unknown' } },
    { layout: { navigation: 'top', primary: 'page:x/y/z' } },
    { layout: { navigation: 'left', primary: 'plans', tertiary: 'timetable' } },
    { layout: { navigation: 'top', primary: 'plans', secondary: 'plans' } },
    { layout: { navigation: 'left', primary: 'page:cards', secondary: 'page:other-plugin/cards' } },
  ])
    assert.throws(() => validatePluginManifest({ ...workbench, ...patch }));
  const minimal = {
    id: 'minimal-example',
    name: '示例',
    description: '说明',
    version: '1.0.0',
    allowedHosts: [],
    apiVersion: 2,
  };
  assert.throws(
    () => validatePluginManifest({ ...minimal, permissions: ['plans.create'] }),
    /页面/,
  );
  assert.throws(() => validatePluginManifest({ ...minimal, permissions: ['ui.theme'] }), /配对/);
  assert.throws(
    () => validatePluginManifest({ ...minimal, apiVersion: 1, permissions: ['ui.pages'] }),
    /API v2/,
  );
  assert.throws(
    () => validatePluginManifest({ ...minimal, apiVersion: 42, futureFeature: true }),
    /版本不兼容/,
  );
});
test('the settings shortcut requires v2 and a navigation grant declaration for the host target', () => {
  const checked = validatePluginManifest(shortcut);
  assert.deepEqual(checked, shortcut);
  assert.ok(Object.isFrozen(checked.navigation));
  const { navigation, ...withoutNavigation } = shortcut;
  assert.throws(() => validatePluginManifest(withoutNavigation), /必须配对/);
  assert.throws(() => validatePluginManifest({ ...shortcut, permissions: [] }), /必须配对/);
  assert.throws(() => validatePluginManifest({ ...shortcut, apiVersion: 1 }), /API v2/);
  assert.throws(
    () => validatePluginManifest({ ...shortcut, navigation: { target: 'all' } }),
    /目标/,
  );
  assert.throws(
    () => validatePluginManifest({ ...shortcut, navigation: { ...navigation, title: '其他' } }),
    /声明无效/,
  );
});
test('packages signed by the unmodified v1 CLI keep their digests across installation and reopen', async (t) => {
  const directory = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-old-sdk-')),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const options = { directory, reservedIDs: [] };
  const store = await PluginPackageStore.open(options);
  const legacy = [
    ['school', '2c31e780389ec936964b8501dc6d5e62aa310d1f3f481653650bc1a4bd0f86bb'],
    ['actions', 'c7d545b35aa5989cca32050371e6d4d8a71534c6293c1b3a5104d0aadf621f6b'],
  ];
  for (const [name, digest] of legacy) {
    const file = path.resolve('tests/fixtures/legacy-v1-' + name + '.teachshell-plugin');
    const pkg = await verifyPluginPackageFile(file);
    assert.equal(pkg.manifest.apiVersion, 1);
    assert.equal(pkg.digest, digest);
    assert.equal(Object.hasOwn(pkg.manifest, 'pages'), false);
    const output = execFileSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/package-plugin.mjs', 'verify', '--input', file],
      { encoding: 'utf8' },
    );
    assert.equal(JSON.parse(output).digest, digest);
    await store.install(await store.inspect(file));
  }
  const reopened = await (await PluginPackageStore.open(options)).list();
  assert.deepEqual(reopened.warnings, []);
  assert.deepEqual(
    reopened.packages.map((p) => p.digest).sort(),
    legacy.map(([, digest]) => digest).sort(),
  );
});
