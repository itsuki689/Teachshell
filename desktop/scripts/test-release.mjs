import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
const executable = path.resolve(
  process.platform === 'darwin'
    ? `release/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Teachshell.app/Contents/MacOS/Teachshell`
    : 'release/win-unpacked/Teachshell.exe',
);
await fs.access(executable);
for (const test of [
  'media-preview.e2e.mjs',
  'plan-undo.e2e.mjs',
  'plan-selection.e2e.mjs',
  'homework-native-sync.e2e.mjs',
  'backup-restore.e2e.mjs',
  'native-preview.e2e.mjs',
  'schedule-controls-parity.e2e.mjs',
  'schedule-workspace.e2e.mjs',
  'schedule-interactions.e2e.mjs',
  'page-refresh.e2e.mjs',
  'toolbar-feedback.e2e.mjs',
  'input-response.e2e.mjs',
  'keyboard-routing.e2e.mjs',
  'schedule-drag.e2e.mjs',
  'e2e-ui-parity.mjs',
  'website-login-ui.e2e.mjs',
  'website-access.e2e.mjs',
  'plugins.e2e.mjs',
  'external-plugins.e2e.mjs',
  'plugin-examples.e2e.mjs',
  'plugin-workbench.e2e.mjs',
  'app-update.e2e.mjs',
]) {
  console.log('RELEASE SUITE', test);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--experimental-strip-types', path.resolve('tests', test)],
      {
        stdio: 'inherit',
        env: { ...process.env, TEACHSHELF_EXECUTABLE: executable },
        timeout: 300_000,
        killSignal: 'SIGKILL',
      },
    );
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) console.error(`${test} terminated (${signal}); suite limit is five minutes`);
      resolve(code ?? 1);
    });
  });
  if (code !== 0) process.exit(code);
}
