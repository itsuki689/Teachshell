import { existsSync } from 'node:fs';
import path from 'node:path';

export const productName = 'Techshell';
export const applicationID = 'com.techshell.desktop';
// Electron derives its encryption service from app.name. Keep the credential
// namespace independent of branding so existing encrypted keys/cookies remain readable.
export const encryptionApplicationName = 'teachshelf-desktop';

/** Reuse existing data in place. A rebrand must never move or recreate a user's library. */
export function applicationDataDirectory(root: string, portable = false): string {
  const current = path.join(root, portable ? 'TechshellData' : 'techshell-desktop');
  const legacy = path.join(root, portable ? 'TeachshellData' : 'teachshelf-desktop');
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}
