import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png'],
        manifest: {
          id: '/',
          name: 'PLANTIFY — Smart Plant Care & AI Identification',
          short_name: 'PLANTIFY',
          description: 'Routine-aware plant care planner, Gemini AI plant identification, live botanical research, and WhatsApp caretaker handoff.',
          theme_color: '#1F4E3D',
          background_color: '#FAF8F3',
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
        injectManifest: {
          rollupFormat: 'iife',
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
      dedupe: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-i18next',
        'i18next',
      ],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-i18next',
        'i18next',
        'motion/react',
        'lucide-react',
        '@supabase/supabase-js',
        'dexie',
        'recharts',
        'three',
        'three/examples/jsm/environments/RoomEnvironment.js',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules')) {
              if (
                id.includes('/node_modules/react/') ||
                id.includes('/node_modules/react-dom/') ||
                id.includes('/node_modules/scheduler/') ||
                id.includes('/node_modules/react-i18next/') ||
                id.includes('/node_modules/i18next/') ||
                id.includes('/node_modules/motion/') ||
                id.includes('/node_modules/framer-motion/') ||
                id.includes('/node_modules/lucide-react/')
              ) {
                return 'react-vendor';
              }
              if (id.includes('/@supabase/')) {
                return 'supabase-vendor';
              }
              if (id.includes('/dexie/')) {
                return 'offline-vendor';
              }
              if (id.includes('/node_modules/three/')) {
                return 'three-vendor';
              }
            }
            if (
              id.includes('src/data/catalogImageBackfill.json') ||
              id.includes('src/data/plantsCatalogSeed.ts')
            ) {
              return 'catalog-data';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio preview (WebSocket proxy disallows HMR sockets).
      hmr: process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true',
      ...(process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true'
        ? {}
        : { ws: false as const }),
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
