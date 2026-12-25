/** Build a committed snapshot so parallel unfinished edits never enter an installed Release. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { unregisterApp } from './macos-bundle.mjs';
const exec = promisify(execFile),
  desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  repo = path.dirname(desktop);
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw new Error('This release command requires an Apple Silicon Mac and arm64 Node.js');
const installers = process.argv.includes('--installers');
const windows = process.argv.includes('--windows');
if (
  process.argv.slice(2).some((arg) => !['--installers', '--windows'].includes(arg)) ||
  (windows && !installers)
)
  throw new Error('Use --installers [--windows] to build distribution packages');
const commit = (await exec('git', ['rev-parse', 'HEAD'], { cwd: repo })).stdout.trim();
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-release-'));
// Keep the unpacked app in the disposable snapshot, outside Spotlight's search paths.
const snapshot = path.join(temporary, 'desktop'),
  output = path.join(snapshot, 'release'),
  destination = path.join(desktop, 'release');
let built;
async function run(command, args, options = {}) {
  await new Promise((resolve, reject) => {
    const p = spawn(command, args, {
      cwd: snapshot,
      stdio: 'inherit',
      env: { ...process.env, TEACHSHELL_BUILD_COMMIT: commit },
      ...options,
    });
    p.on('error', reject);
    p.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(command + ' exited ' + code)),
    );
  });
}
try {
  await exec(
    'git',
    [
      'archive',
      '--format=tar',
      '--output=' + path.join(temporary, 'source.tar'),
      commit,
      'desktop',
      'LICENSE',
      'LICENSING.md',
      'THIRD_PARTY_NOTICES.md',
      // Packaged regressions load the same committed timetable fixtures as CI.
      'Resources/Timetable',
    ],
    { cwd: repo },
  );
  await exec('/usr/bin/tar', ['-xf', path.join(temporary, 'source.tar'), '-C', temporary]);
  await fs.symlink(path.join(desktop, 'node_modules'), path.join(snapshot, 'node_modules'), 'dir');
  console.log('Building committed Release ' + commit);
  await run('npm', ['run', 'build']);
  // Daily .app builds can reuse npm's already installed runtime. Require the
  // committed lockfile's exact version and the target binary architecture.
  let runtime = [];
  if (!installers) {
    const locked = JSON.parse(await fs.readFile(path.join(snapshot, 'package-lock.json'), 'utf8'));
    const dist = path.join(desktop, 'node_modules/electron/dist');
    try {
      const version = (await fs.readFile(path.join(dist, 'version'), 'utf8')).trim();
      const arch = (
        await exec('/usr/bin/lipo', [
          '-archs',
          path.join(dist, 'Electron.app/Contents/MacOS/Electron'),
        ])
      ).stdout.trim();
      if (version === locked.packages['node_modules/electron'].version && arch === process.arch) {
        runtime = ['--config.electronDist=' + dist];
        console.log(
          'Using installed Electron ' + version + ' (' + arch + ') from the committed lockfile',
        );
      }
    } catch {
      // An absent/incompatible local runtime uses electron-builder's normal download path.
    }
  }
  await run(process.execPath, [
    path.join(desktop, 'node_modules/electron-builder/out/cli/cli.js'),
    '--mac',
    ...(installers ? [] : ['--dir']),
    '--' + process.arch,
    '--publish',
    'never',
    '--config.directories.output=' + output,
    ...runtime,
  ]);
  const metadata = JSON.parse(await fs.readFile(path.join(snapshot, 'package.json'), 'utf8'));
  built = path.join(
    output,
    process.arch === 'arm64' ? 'mac-arm64' : 'mac',
    metadata.build.productName + '.app',
  );
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', built]);
  const asar = await import(path.join(desktop, 'node_modules/@electron/asar/lib/asar.js'));
  const release = JSON.parse(
    asar
      .extractFile(
        path.join(built, 'Contents/Resources/app.asar'),
        'dist-electron/release-info.json',
      )
      .toString('utf8'),
  );
  if (release.commit !== commit || release.version !== metadata.version)
    throw new Error('Release metadata does not match the committed build');
  if (installers) {
    await run(process.execPath, [
      path.join(snapshot, 'scripts/verify-release.mjs'),
      'darwin',
      process.arch,
    ]);
    if (windows) {
      await run(process.execPath, [
        path.join(desktop, 'node_modules/electron-builder/out/cli/cli.js'),
        '--win',
        '--x64',
        '--publish',
        'never',
        '--config.directories.output=' + output,
      ]);
      await run(process.execPath, [
        path.join(snapshot, 'scripts/verify-release.mjs'),
        'win32',
        'x64',
      ]);
    }
    await fs.mkdir(destination, { recursive: true });
    await run(process.execPath, [path.join(snapshot, 'scripts/test-release.mjs')], {
      env: {
        ...process.env,
        TEACHSHELL_BUILD_COMMIT: commit,
        TEACHSHELF_SCREENSHOT_DIR: path.join(destination, 'qa-release-' + commit.slice(0, 7)),
      },
    });
    // Preserve distribution files and manifests, never the unpacked test applications.
    for (const entry of await fs.readdir(output, { withFileTypes: true })) {
      if (entry.isFile())
        await fs.copyFile(path.join(output, entry.name), path.join(destination, entry.name));
    }
  }
  await run(process.execPath, [path.join(desktop, 'scripts/install-macos.mjs'), built], {
    cwd: desktop,
  });
  console.log(
    'Installed and registered committed Teachshell Release ' +
      release.version +
      ' (' +
      commit.slice(0, 7) +
      ')',
  );
} finally {
  if (built) await unregisterApp(built).catch((error) => console.warn(error.message));
  await fs.rm(temporary, { recursive: true, force: true });
}
