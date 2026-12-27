import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tests = [
  'electron.e2e.mjs',
  'semesters.e2e.mjs',
  'semester-lifecycle.e2e.mjs',
  'assignments.e2e.mjs',
  'library-backups.e2e.mjs',
  'deadline-reminders.e2e.mjs',
  'today.e2e.mjs',
  'schedule-drag.e2e.mjs',
  'media-preview.e2e.mjs',
  'plan-undo.e2e.mjs',
  'plan-draft.e2e.mjs',
  'plan-materials.e2e.mjs',
  'plan-selection.e2e.mjs',
  'homework-native-sync.e2e.mjs',
  'backup-restore.e2e.mjs',
  'native-preview.e2e.mjs',
  'schedule-workspace.e2e.mjs',
  'schedule-interactions.e2e.mjs',
  'schedule-quick-add.e2e.mjs',
  'schedule-native-sync.e2e.mjs',
  'schedule-controls-parity.e2e.mjs',
  'schedule-week-navigation.e2e.mjs',
  'schedule-dense-week.e2e.mjs',
  'schedule-contact.e2e.mjs',
  'scroll-bounce.e2e.mjs',
  'material-native-sync.e2e.mjs',
  'material-tree.e2e.mjs',
  'selection-controls.e2e.mjs',
  'sidebar-interactions.e2e.mjs',
  'reminders.e2e.mjs',
  'schedule-presentation.e2e.mjs',
  'toolbar.e2e.mjs',
  'toolbar-feedback.e2e.mjs',
  'input-response.e2e.mjs',
  'keyboard-routing.e2e.mjs',
  'page-refresh.e2e.mjs',
  'inline-search.e2e.mjs',
  'library-search.e2e.mjs',
  'website-login-ui.e2e.mjs',
  'website-access.e2e.mjs',
  'plugins.e2e.mjs',
  'external-plugins.e2e.mjs',
  'plugin-examples.e2e.mjs',
  'plugin-workbench.e2e.mjs',
  'workspace-sync.e2e.mjs',
  'e2e-component-sync.mjs',
  'settings-lifecycle.e2e.mjs',
  'settings-key-recovery.e2e.mjs',
  'app-update.e2e.mjs',
  'e2e-ui-parity.mjs',
  'page-layout.e2e.mjs',
  'week-layout.e2e.mjs',
  'controls-parity.e2e.mjs',
  'appearance-week.e2e.mjs',
];
// The transport test bundles the source into a separate minimal Electron host.
// The other suites exercise the actual installed app when an executable is set.
if (!process.env.TEACHSHELF_EXECUTABLE)
  tests.push(
    'website-login.e2e.mjs',
    'website-adapters.e2e.mjs',
    'website-plugin-access.e2e.mjs',
    'external-runtime.e2e.mjs',
  );
// Only opt in suites that never raise/focus a native window, invoke a system
// chooser without a stub, or require the foreground application's shortcuts.
const background = process.argv.includes('--background');
const backgroundSuites = [
  'plan-draft',
  'media-preview',
  'material-tree',
  'today',
  'assignments',
  'page-layout',
  'controls-parity',
  'schedule-workspace',
  'sidebar-interactions',
  'toolbar-feedback',
  'input-response',
].map((name) => name + '.e2e.mjs');
if (background && process.env.TEACHSHELF_EXECUTABLE)
  throw new Error('Background tests require a source build. Unset TEACHSHELF_EXECUTABLE.');
const failed = [];
for (const test of background ? backgroundSuites : tests) {
  console.log('SUITE', test);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'tests', test)], {
      cwd: root,
      stdio: 'inherit',
      env: background
        ? { ...process.env, TEACHSHELL_BACKGROUND_TEST: '1', TEACHSHELF_DEV_URL: '' }
        : process.env,
      timeout: 300_000,
      killSignal: 'SIGKILL',
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) console.error(`${test} terminated (${signal}); suite limit is five minutes`);
      resolve(code ?? 1);
    });
  });
  if (code !== 0) {
    failed.push(test);
  }
}
if (failed.length) {
  console.error('FAILED SUITES', failed.join(', '));
  process.exitCode = 1;
}
