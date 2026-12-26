import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createServer, resolveConfig } from 'vite';

test('only the Vite dev server permits the local HMR websocket', async (t) => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src 'self';/);
  const build = await resolveConfig({}, 'build');
  assert.ok(!build.plugins.some((plugin) => plugin.name === 'teachshell-dev-hmr-csp'));
  const dev = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => dev.close());
  const transformed = await dev.transformIndexHtml('/', html);
  assert.match(transformed, /connect-src 'self' ws:\/\/127\.0\.0\.1:5173;/);
});
