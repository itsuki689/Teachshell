import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
const host = '127.0.0.1';

export default defineConfig(({ mode, command }) => {
  const preview = command === 'serve' && mode === 'browser';
  const port = preview ? 5174 : 5173;
  return {
    plugins: [
      vue(),
      {
        name: 'teachshell-dev-hmr-csp',
        apply: 'serve',
        transformIndexHtml: {
          order: 'pre',
          handler(html, context) {
            const address = context.server?.httpServer?.address();
            const listeningPort = address && typeof address !== 'string' ? address.port : port;
            const page = preview
              ? html.replace('/src/main.ts', '/src/browser-preview/main.ts')
              : html;
            return page.replace(
              "connect-src 'self';",
              `connect-src 'self' ws://${host}:${listeningPort};`,
            );
          },
        },
      },
    ],
    base: './',
    server: { host, port, strictPort: true },
    build: { outDir: 'dist', target: 'es2022' },
  };
});
