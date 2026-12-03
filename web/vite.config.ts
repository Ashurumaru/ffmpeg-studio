import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5179,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4785',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:4785',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 5179,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4785',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:4785',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
