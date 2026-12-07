// SPDX-License-Identifier: MPL-2.0
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function buildLicenses(commit) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid license source revision');
  const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = path.join(desktop, 'dist-electron/licenses');
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(output, { recursive: true });
  for (const [source, target] of [
    ['../LICENSE', 'MPL-2.0.txt'],
    ['../LICENSING.md', 'LICENSING.md'],
    ['../THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
    ['plugin-sdk/LICENSE', 'plugin-sdk-MIT.txt'],
    ['electron/services/website/scripts/LICENSE-APACHE-2.0.txt', 'timetable-Apache-2.0.txt'],
    ['electron/services/website/scripts/NOTICE.txt', 'timetable-NOTICE.txt'],
  ])
    await fs.copyFile(path.join(desktop, source), path.join(output, target));
  const lock = JSON.parse(await fs.readFile(path.join(desktop, 'package-lock.json'), 'utf8'));
  const inventory = [];
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (!location || entry.dev) continue;
    const directory = path.join(desktop, location);
    let names;
    try {
      names = await fs.readdir(directory);
    } catch (error) {
      if (entry.optional && error.code === 'ENOENT') continue;
      throw error;
    }
    const metadata = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
    const licenses = names
      .filter((name) => /^(licen[sc]e|notice|copying)([._-]|$)/i.test(name))
      .sort();
    if (!licenses.length) throw new Error(`Missing dependency license: ${location}`);
    // Avoid node_modules directory names: packagers apply dependency-specific exclusion rules there.
    const licenseLocation = location.replaceAll('node_modules/', 'packages/');
    const destination = path.join(output, 'dependencies', licenseLocation);
    await fs.mkdir(destination, { recursive: true });
    for (const name of licenses)
      await fs.cp(path.join(directory, name), path.join(destination, name), { recursive: true });
    inventory.push({
      name: metadata.name,
      version: metadata.version,
      license: metadata.license ?? entry.license,
      location,
      files: licenses.map((name) => `dependencies/${licenseLocation}/${name}`),
    });
  }
  await fs.writeFile(
    path.join(output, 'dependencies.json'),
    JSON.stringify(inventory, null, 2) + '\n',
  );
  await fs.writeFile(
    path.join(output, 'source.json'),
    JSON.stringify(
      {
        commit,
        sourceURL: `https://github.com/itsuki689/Teachshell/tree/${commit}`,
        application: 'MPL-2.0',
        pluginSDK: 'MIT',
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`Bundled application, SDK and ${inventory.length} dependency license notices`);
}
