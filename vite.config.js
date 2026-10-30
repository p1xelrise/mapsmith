import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

// Two pages: the landing page (index.html) and the app (app/index.html).
// MAPSMITH_BASE is set by the GitHub Pages workflow ("/mapsmith/");
// local dev and the Tauri desktop build use "/".
export default defineConfig({
  base: process.env.MAPSMITH_BASE || '/',
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: 'esnext',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: `${root}index.html`,
        app: `${root}app/index.html`,
      },
    },
  },
});
