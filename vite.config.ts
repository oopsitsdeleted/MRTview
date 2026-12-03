import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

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
    },
  };
});
