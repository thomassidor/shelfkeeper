import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// In development Vite serves the app and passes /api to the server (npm run dev at the root).
// SHELFKEEPER_DEV_HOST=0.0.0.0 lets a phone on the network reach it (through HTTPS: see README).
// The service worker (src/sw.ts) is built for production only; `npm run build` makes it.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], minify: true },
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'fonts/*.woff2'],
      manifest: {
        name: 'Shelfkeeper',
        short_name: 'Shelfkeeper',
        description: 'Forrådet med datoer: hvad skal bruges snart, og er I klar til en krise.',
        lang: 'da',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f6f5f1',
        theme_color: '#f6f5f1',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    host: process.env.SHELFKEEPER_DEV_HOST || '127.0.0.1',
    port: 5173,
    allowedHosts: true,
    proxy: { '/api': 'http://127.0.0.1:4323', '/photos': 'http://127.0.0.1:4323' },
  },
  build: { outDir: 'dist', sourcemap: true },
});
