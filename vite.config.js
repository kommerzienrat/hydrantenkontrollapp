import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages liefert die App unter /<repo-name>/ aus.
const base = process.env.BASE_PATH ?? '/hydrantenkontrollapp/'

import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Hydrantenkontrolle',
        short_name: 'Hydranten',
        description: 'Erfassung der jährlichen Hydrantenkontrolle – offline, ohne Server',
        lang: 'de',
        theme_color: '#c4161c',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        // OCR runtime and pdf.js (about 7 MB) are only needed for importing a
        // hydrant list, so they are loaded on demand and not precached.
        globIgnores: ['ocr/**', '**/pdf.worker*', '**/pdf-*.js'],
        // Map tiles: keep tiles the user has viewed, so known areas work
        // offline and OSM servers see fewer requests. Only CORS responses
        // (status 200) are cached; opaque responses would inflate storage use.
        // No prefetching: the OSM tile policy forbids bulk downloads.
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-kacheln',
              expiration: { maxEntries: 1000, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
})
