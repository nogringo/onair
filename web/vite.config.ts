/// <reference types="vitest/config" />
import { defineConfig } from 'vite'

const mediamtx = process.env.MEDIAMTX_HOST ?? '127.0.0.1'

export default defineConfig({
  // hls.js is loaded lazily, only by the viewer page.
  build: { chunkSizeWarningLimit: 600 },
  server: {
    proxy: {
      '^/live/.+/whip(/.*)?$': { target: `http://${mediamtx}:8889` },
      '/live/': { target: `http://${mediamtx}:8888` },
      '/allowed/': { target: 'http://127.0.0.1:8080' },
      '/thumbs/': { target: 'http://127.0.0.1:8080' },
      '/ended/': { target: 'http://127.0.0.1:8080' },
    },
  },
  test: { environment: 'happy-dom' },
})
