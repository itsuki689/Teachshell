import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function buildScrollContact() {
  if (process.platform !== 'darwin') return;
  if (process.arch !== 'arm64') throw new Error('macOS builds require arm64 Node.js');
  await fs.mkdir('dist-electron', { recursive: true });
  // Node-API v8 is ABI-stable across Node and Electron; no Electron headers needed.
  const headers = path.resolve(path.dirname(process.execPath), '../include/node');
  await fs.access(path.join(headers, 'node_api.h'));
  execFileSync(
    'xcrun',
    [
      'clang++',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-std=c++17',
      '-fobjc-arc',
      '-O2',
      '-arch',
      'arm64',
      '-mmacosx-version-min=12.0',
      '-I',
      headers,
      '-framework',
      'AppKit',
      'electron/native/scroll-contact.mm',
      '-o',
      'dist-electron/scroll-contact.node',
    ],
    { stdio: 'inherit' },
  );
  execFileSync('/usr/bin/codesign', [
    '--force',
    '--sign',
    '-',
    'dist-electron/scroll-contact.node',
  ]);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', 'dist-electron/scroll-contact.node']);
}
