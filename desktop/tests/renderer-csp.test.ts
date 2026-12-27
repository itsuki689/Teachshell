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

test('the in-memory preview is restricted to the dedicated browser development entry', async (t) => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const mode of ['development', 'browser']) {
    const dev = await createServer({
      mode,
      server: { middlewareMode: true, watch: null, ws: false },
      optimizeDeps: { noDiscovery: true },
    });
    t.after(() => dev.close());
    const page = await dev.transformIndexHtml('/', html);
    assert.equal(page.includes('/src/browser-preview/main.ts'), mode === 'browser');
    assert.equal(page.includes('/src/main.ts'), mode !== 'browser');
    assert.equal(dev.config.server.host, '127.0.0.1');
    assert.equal(dev.config.server.port, mode === 'browser' ? 5174 : 5173);
  }
  const build = await resolveConfig({ mode: 'browser' }, 'build');
  assert.ok(!build.plugins.some((plugin) => plugin.name === 'teachshell-dev-hmr-csp'));
  assert.ok(!html.includes('browser-preview'));
});
