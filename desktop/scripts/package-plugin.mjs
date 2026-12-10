#!/usr/bin/env node
// Run with Node 22.6+ and --experimental-strip-types; no plugin code is evaluated.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import {
  canonicalPluginPayload,
  verifyPluginPackage,
  verifyPluginPackageFile,
} from '../electron/services/plugins/packages.ts';
import { reservedPluginIDs } from '../electron/services/plugins/builtins.ts';

const [command, ...argv] = process.argv.slice(2);
const options = new Map();
for (let i = 0; i < argv.length; i += 2) {
  if (
    !argv[i]?.startsWith('--') ||
    !argv[i + 1] ||
    argv[i + 1].startsWith('--') ||
    options.has(argv[i])
  )
    throw new Error('Options must be unique --name value pairs');
  options.set(argv[i], argv[i + 1]);
}
function required(name) {
  if (!options.has(name)) throw new Error('Missing option: ' + name);
  return options.get(name);
}
function exact(names) {
  for (const key of options.keys())
    if (!names.includes(key)) throw new Error('Unknown option: ' + key);
}
async function writeNew(file, text, mode = 0o600) {
  const handle = await fs.open(path.resolve(file), 'wx', mode);
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
if (command === 'keygen') {
  exact(['--private-key', '--public-key']);
  const privatePath = path.resolve(required('--private-key')),
    publicPath = path.resolve(required('--public-key'));
  if (privatePath === publicPath) throw new Error('Private and public key paths must differ');
  // Check both destinations before writing either; the exclusive opens still protect against races.
  for (const target of [privatePath, publicPath]) {
    try {
      await fs.lstat(target);
      throw new Error('Refusing to overwrite key: ' + target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const pair = generateKeyPairSync('ed25519');
  await writeNew(privatePath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  await writeNew(publicPath, pair.publicKey.export({ type: 'spki', format: 'pem' }), 0o644);
  process.stdout.write(
    'Created Ed25519 keys. Keep the private key outside distributed plugin files.\n',
  );
} else if (command === 'verify') {
  exact(['--input']);
  const pkg = await verifyPluginPackageFile(path.resolve(required('--input')), reservedPluginIDs);
  process.stdout.write(
    JSON.stringify(
      {
        id: pkg.manifest.id,
        version: pkg.manifest.version,
        apiVersion: pkg.manifest.apiVersion,
        publisher: pkg.publisher.name,
        fingerprint: pkg.fingerprint,
        digest: pkg.digest,
        permissions: pkg.manifest.permissions,
      },
      null,
      2,
    ) + '\n',
  );
} else if (command === 'pack') {
  exact(['--manifest', '--code', '--publisher', '--private-key', '--output', '--adapter']);
  const output = required('--output');
  if (path.extname(output) !== '.teachshell-plugin')
    throw new Error('Output must end in .teachshell-plugin');
  const key = createPrivateKey(await fs.readFile(required('--private-key'), 'utf8'));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 private key is required');
  const payload = {
    formatVersion: 1,
    manifest: JSON.parse(await fs.readFile(required('--manifest'), 'utf8')),
    publisher: {
      name: required('--publisher'),
      publicKey: createPublicKey(key).export({ type: 'spki', format: 'pem' }),
    },
    code: await fs.readFile(required('--code'), 'utf8'),
    ...(options.has('--adapter')
      ? { adapter: JSON.parse(await fs.readFile(required('--adapter'), 'utf8')) }
      : {}),
  };
  const signed = {
    ...payload,
    signature: sign(null, Buffer.from(canonicalPluginPayload(payload)), key).toString('base64'),
  };
  const encoded = JSON.stringify(signed, null, 2) + '\n';
  const checked = verifyPluginPackage(encoded, reservedPluginIDs);
  await writeNew(output, encoded);
  process.stdout.write(
    `${checked.manifest.id} ${checked.manifest.version}\n${checked.fingerprint}\nSelf-signing proves key possession, not publisher identity or trust.\n`,
  );
} else {
  throw new Error(
    'Usage: node --experimental-strip-types scripts/package-plugin.mjs keygen --private-key KEY --public-key KEY.pub\nOr: ... pack --manifest manifest.json --code plugin.js --publisher NAME --private-key KEY --output NAME.teachshell-plugin [--adapter adapter.json]\nOr: ... verify --input NAME.teachshell-plugin',
  );
}
