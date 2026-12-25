import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const register =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

export const registerApp = (bundle) => exec(register, ['-f', bundle]);
export async function unregisterApp(bundle) {
  try {
    await exec(register, ['-u', bundle]);
  } catch (error) {
    // An unregistered build or a manually copied app may have no record to remove.
    if (!/: -10814\b/.test(error.stderr)) throw error;
  }
}

export async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// macOS recognizes Contents/Info.plist even inside a hidden or renamed folder.
// Keep both directories intact so restoring a signed bundle takes just two renames.
async function moveBundle(from, to, contents, renamed) {
  if (
    !(await fs.lstat(from)).isDirectory() ||
    !(await fs.lstat(path.join(from, contents))).isDirectory()
  )
    throw new Error('Unsafe application directory');
  for (const file of [to, path.join(from, renamed)])
    if (await exists(file)) throw new Error('Refusing to overwrite ' + file);
  await fs.rename(from, to);
  try {
    await fs.rename(path.join(to, contents), path.join(to, renamed));
  } catch (error) {
    await fs.rename(to, from);
    throw error;
  }
}

export const saveBundle = (original, backup) =>
  moveBundle(original, backup, 'Contents', 'Contents.saved');
export const restoreBundle = (backup, original) =>
  moveBundle(backup, original, 'Contents.saved', 'Contents');
