import path from 'node:path';

/** electron-builder's launcher supplies the outer EXE location (execPath is temporary). */
export function portableDirectory(
  platform: string,
  packaged: boolean,
  env: NodeJS.ProcessEnv,
): string | undefined {
  if (platform !== 'win32' || !packaged || env.TEACHSHELF_TEST_ROOT) return;
  const directory = env.PORTABLE_EXECUTABLE_DIR;
  if (directory === undefined) return;
  if (!path.win32.isAbsolute(directory) || directory.includes('\0'))
    throw new Error('便携版程序目录无效，请从可写文件夹运行便携 EXE');
  return directory;
}

/** Only paths inside the portable folder travel with it. External libraries stay absolute. */
export function storePortablePath(value: string, root?: string): string {
  if (!root) return value;
  const relative = path.relative(root, value);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    return value;
  return './' + relative.split(path.sep).join('/');
}

export function resolvePortablePath(value: string, root?: string): string {
  if (!root || !value.startsWith('./')) return value;
  if (value.includes('\0')) throw new Error('便携资料路径无效');
  const resolved = path.resolve(root, value);
  if (!storePortablePath(resolved, root).startsWith('./'))
    throw new Error('便携资料路径超出程序目录');
  return resolved;
}
