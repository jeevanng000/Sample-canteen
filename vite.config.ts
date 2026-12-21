import 'dotenv/config';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {canteenServerVitePlugin} from './src/server/canteenServerPlugin.ts';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      canteenServerVitePlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'Saptien · SAPTHAGIRI NPS UNIVERSITY',
          short_name: 'Saptien',
          description: 'Official SAPTHAGIRI NPS UNIVERSITY (Saptien) campus pre-ordering web app with live menu, pickup tokens, kitchen KDS, SaptienPay UPI, Saptien Wallet, and daily reconciliation.',
          theme_color: '#0f172a',
          background_color: '#f8fafc',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallback: '/index.html',
          navigateFallbackAllowlist: [/^\/.*$/],
          navigateFallbackDenylist: [/^\/api\//, /^\/__/, /^\/_aistudio/],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
    ],
    appType: 'spa' as const,
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Accept preview/sandbox hosts (e.g. *.e2b.app, LAN IPs) so the app can be
      // opened from any device on the network — required for multi-phone testing.
      allowedHosts: true as const,
      host: true,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
