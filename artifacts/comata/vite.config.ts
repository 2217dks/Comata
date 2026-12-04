import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { build as bundle } from 'esbuild';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT ?? '5000';
const port = Number(rawPort);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base: basePath,
  // Keep one .env at the repository root for local development.
  envDir: path.resolve(import.meta.dirname, '..', '..'),
  plugins: [
    {
      name: 'comata-inline-widget-toolkit',
      resolveId(id) { if (id === 'virtual:comata-widget-runtime') return '\0comata-widget-runtime'; },
      async load(id) {
        if (id !== '\0comata-widget-runtime') return;
        const result = await bundle({
          entryPoints: [path.resolve(import.meta.dirname, 'src/widgets/runtime.tsx')],
          tsconfig: path.resolve(import.meta.dirname, 'tsconfig.json'),
          bundle: true, write: false, format: 'iife', platform: 'browser',
          target: 'es2022', jsx: 'automatic', minify: true,
          define: { 'process.env.NODE_ENV': '"production"' },
        });
        return `export default ${JSON.stringify(result.outputFiles[0].text)};`;
      },
    },
    react(),
    tailwindcss({ optimize: false }),
    ...(process.env.NODE_ENV !== 'production' ? [runtimeErrorOverlay()] : []),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
