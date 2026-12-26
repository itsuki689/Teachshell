import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
const host = '127.0.0.1';
const port = 5173;

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'teachshell-dev-hmr-csp',
      apply: 'serve',
      transformIndexHtml(html) {
        return html.replace("connect-src 'self';", `connect-src 'self' ws://${host}:${port};`);
      },
    },
  ],
  base: './',
  server: { host, port, strictPort: true },
  build: { outDir: 'dist', target: 'es2022' },
});
