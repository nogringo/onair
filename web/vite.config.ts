/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite'

const mediamtx = process.env.MEDIAMTX_HOST ?? '127.0.0.1'

export default defineConfig(({ mode }) => {
  checkMediaUrl(loadEnv(mode, process.cwd()).VITE_MEDIA_URL)
  return {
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
  }
})

// The auth service checks NIP-98 token paths from the root, and MediaMTX's WHIP Location is a path from the root.
function checkMediaUrl(value: string | undefined) {
  if (!value) return
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`VITE_MEDIA_URL is not a URL: ${value}`)
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`VITE_MEDIA_URL must be an origin with no path, such as https://media.example.com, not ${value}`)
  }
}
