import { existsSync } from 'node:fs';
import path from 'node:path';

export const productName = 'Teachshell';
export const applicationID = 'com.teachshell.desktop';
// Electron derives its encryption service from app.name. Keep the credential
// namespace independent of branding so existing encrypted keys/cookies remain readable.
export const encryptionApplicationName = 'teachshelf-desktop';

/** Reuse existing data in place. A rebrand must never move or recreate a user's library. */
export function applicationDataDirectory(root: string, portable = false): string {
  const current = path.join(root, portable ? 'TeachshellData' : 'teachshell-desktop');
  const previousNames = portable ? ['TechshellData'] : ['techshell-desktop', 'teachshelf-desktop'];
  return (
    [current, ...previousNames.map((name) => path.join(root, name))].find(existsSync) ?? current
  );
}
