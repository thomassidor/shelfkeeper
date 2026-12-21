import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development Vite serves the app and passes /api to the server (npm run dev at the root).
// SHELFKEEPER_DEV_HOST=0.0.0.0 lets a phone on the network reach it (through HTTPS: see README).
export default defineConfig({
  plugins: [react()],
  server: {
    host: process.env.SHELFKEEPER_DEV_HOST || '127.0.0.1',
    port: 5173,
    allowedHosts: true,
    proxy: { '/api': 'http://127.0.0.1:4323', '/photos': 'http://127.0.0.1:4323' },
  },
  build: { outDir: 'dist', sourcemap: true },
});
