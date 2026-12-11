import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Reads local-only `apikey.env` (`API_KEY="..."`) strictly during `vite dev`
 * (`command === 'serve'`). Production builds (`command === 'build'`) NEVER read
 * or embed this file so the key stays 100% local for testing only.
 */
function loadDevOnlyGoogleMapsKey(command: 'build' | 'serve'): string {
  if (command !== 'serve') return '';
  const keyPath = resolve(__dirname, 'apikey.env');
  if (!existsSync(keyPath)) return '';
  try {
    const raw = readFileSync(keyPath, 'utf8');
    const match = raw.match(/^\s*API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/m);
    return match?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}

export default defineConfig(({ command, mode }) => {
  const enableHttps = mode === 'https' || process.env.HTTPS === 'true';
  const devOnlyGoogleMapsKey = loadDevOnlyGoogleMapsKey(command);

  return {
    base: process.env.VITE_BASE_PATH ?? (command === 'build' ? '/MRTview/' : '/'),
    define: {
      ...(command === 'serve' && devOnlyGoogleMapsKey
        ? {
            'import.meta.env.VITE_GOOGLE_MAPS_API_KEY': JSON.stringify(
              devOnlyGoogleMapsKey
            ),
          }
        : {}),
    },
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
