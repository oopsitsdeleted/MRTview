import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ command, mode }) => {
  const enableHttps = mode === 'https' || process.env.HTTPS === 'true';

  return {
    base: process.env.VITE_BASE_PATH ?? (command === 'build' ? '/MRTview/' : '/'),
    plugins: [
      react(),
      ...(enableHttps ? [basicSsl()] : []),
    ],
    server: {
      host: true,
      port: 5173,
    },
    build: {
      target: 'es2022',
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'index.html'),
          tester: resolve(__dirname, 'tester.html'),
        },
        output: {
          manualChunks: {
            maplibre: ['maplibre-gl'],
            three: ['three'],
          },
        },
      },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      server: {
        deps: {
          inline: ['@material/material-color-utilities'],
        },
      },
    },
  };
});
