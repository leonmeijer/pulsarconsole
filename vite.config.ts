import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

const base = process.env.VITE_PULSAR_BASE_PATH === '/pulsar/' ? '/pulsar/' : '/'
const apiPrefix = base === '/' ? '/api' : base + 'api'
const websocketPath = apiPrefix + '/v1/ws'
const upstreamPath = (url: string) => base === '/' ? url : url.slice('/pulsar'.length)

// https://vite.dev/config/
export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\// },
            { name: 'motion', test: /node_modules\/(framer-motion|motion-dom|motion-utils)\// },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      [websocketPath]: {
        target: 'ws://127.0.0.1:8000',
        ws: true,
        rewrite: upstreamPath,
      },
      [apiPrefix]: {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: upstreamPath,
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'src/test/',
        '**/*.d.ts',
        '**/*.config.*',
        'dist/',
      ],
    },
    css: true,
  },
})
