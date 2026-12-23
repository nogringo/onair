import { STREAM_PATH, authorize, isEnding, validToken } from './authorize.js'
import { forApple, waitingPath } from './playlist.js'
import { livePathOf, previewPage } from './preview.js'

const MAX_JSON_BODY = 64 * 1024
export const MAX_THUMBNAIL = 256 * 1024
const ALLOWED_PATH = /^\/allowed\/([0-9a-f]{64})$/
const THUMBNAIL_PATH = /^\/thumbs\/(live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64})\.jpg$/
const ENDING_PATH = /^\/ended\/(live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64})$/
const VIEWERS_PATH = /^\/viewers\/(live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64})$/
const PLAYLIST_PATH = /^\/live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64}\/\w+\.m3u8$/
const SHARED_PATH = /^\/(naddr1[0-9a-z]+)$/
// Called by MediaMTX's runOnUnavailable hook. Caddy does not route it: only the stack's network reaches it.
const STOPPED_PATH = /^\/stopped\/(live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64})$/
const CORS = { 'Access-Control-Allow-Origin': '*' }

// `allowlist` needs `size` and `has(pubkey)`, `publish(event)` sends an event to the live's relays,
// `viewers(path)` counts who watches a live, `fetchPlaylist(path, headers)` asks MediaMTX for a playlist,
// and MediaMTX's API is open to whoever gives `apiPassword`.
export function createHandler({ allowlist, thumbnails, endings, publish, viewers, fetchPlaylist, apiPassword }) {
  return async (req, res) => {
    const { pathname, search } = new URL(req.url ?? '/', 'http://localhost')

    const asked = ALLOWED_PATH.exec(pathname)?.[1]
    if (asked && req.method === 'GET') {
      if (!allowlist.size) return res.writeHead(503, CORS).end()
      res
        .writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ allowed: allowlist.has(asked) }))
      return
    }

    const thumbnail = THUMBNAIL_PATH.exec(pathname)?.[1]
    if (thumbnail) return handleThumbnail(req, res, thumbnail, pathname)

    const ending = ENDING_PATH.exec(pathname)?.[1]
    if (ending) return handleEnding(req, res, ending)

    const watched = VIEWERS_PATH.exec(pathname)?.[1]
    if (watched) return handleViewers(req, res, watched)

    if (PLAYLIST_PATH.test(pathname)) return handlePlaylist(req, res, pathname + search)

    const shared = SHARED_PATH.exec(pathname)?.[1]
    if (shared) return handleShared(req, res, shared)

    const stopped = STOPPED_PATH.exec(pathname)?.[1]
    if (stopped && req.method === 'POST') {
      const event = endings.get(stopped)
      endings.delete(stopped)
      if (event) {
        publish(event).then(
          (count) => console.log(`ended "${stopped}" on ${count} relays`),
          (e) => console.error(`could not end "${stopped}": ${e.message}`),
        )
      }
      return res.writeHead(204).end()
    }

    if (req.method !== 'POST' || pathname !== '/auth') return res.writeHead(404).end()

    const request = (await readJson(req)) ?? {}

    const allowed =
      request.action === 'api'
        ? Boolean(apiPassword) && request.password === apiPassword
        : authorize(request, (pubkey) => allowlist.has(pubkey))
    if (!allowed && request.action === 'publish') {
      console.log(`refused publish on "${request.path}" from ${request.ip}`)
    }
    res.writeHead(allowed ? 200 : 401).end()
  }

  async function handleThumbnail(req, res, path, pathname) {
    if (req.method === 'OPTIONS') return preflight(res, 'GET, PUT')

    if (req.method === 'GET' || req.method === 'HEAD') {
      const image = thumbnails.get(path)
      if (!image) return res.writeHead(404, CORS).end()
      res
        .writeHead(200, {
          ...CORS,
          'Content-Type': 'image/jpeg',
          'Content-Length': image.length,
          'Cache-Control': 'public, max-age=60',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(req.method === 'HEAD' ? undefined : image)
      return
    }

    if (req.method !== 'PUT') return res.writeHead(405, { ...CORS, Allow: 'GET, PUT' }).end()

    const owner = STREAM_PATH.exec(path)[1]
    const token = req.headers.authorization
    if (!allowlist.has(owner) || !validToken(token, { pubkey: owner, method: 'PUT', path: pathname })) {
      console.log(`refused thumbnail for "${path}" from ${req.headers['x-forwarded-for'] ?? req.socket.remoteAddress}`)
      return res.writeHead(401, CORS).end()
    }
    if (req.headers['content-type'] !== 'image/jpeg') return res.writeHead(415, CORS).end()
    if (Number(req.headers['content-length']) > MAX_THUMBNAIL) return res.writeHead(413, CORS).end()

    const image = await readBody(req, MAX_THUMBNAIL)
    if (!image) return res.writeHead(413, CORS).end()
    if (!isJpeg(image)) return res.writeHead(415, CORS).end()
    thumbnails.put(path, image)
    res.writeHead(204, CORS).end()
  }

  // The page sends the ended event of its live ahead of time, to publish if the stream stops without it.
  async function handleEnding(req, res, path) {
    if (req.method === 'OPTIONS') return preflight(res, 'PUT')
    if (req.method !== 'PUT') return res.writeHead(405, { ...CORS, Allow: 'PUT' }).end()

    const event = await readJson(req)
    if (!isEnding(event, path) || !allowlist.has(event.pubkey)) return res.writeHead(400, CORS).end()
    const known = endings.get(path)
    if (!known || known.created_at < event.created_at) endings.put(path, event)
    res.writeHead(204, CORS).end()
  }

  function handleShared(req, res, naddr) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET' }).end()
    // The ended event sent ahead has the live's title and picture, and goes away when the stream stops.
    const page = previewPage(naddr, endings.get(livePathOf(naddr)))
    res
      .writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(page),
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
      })
      .end(req.method === 'HEAD' ? undefined : page)
  }

  // Caddy sends only Apple's player here: the others read MediaMTX's playlists as they are.
  async function handlePlaylist(req, res, path) {
    if (req.method !== 'GET') return res.writeHead(405, { ...CORS, Allow: 'GET' }).end()
    let response, playlist
    try {
      response = await fetchPlaylist(path, req.headers)
      playlist = forApple(await response.text())
      const waiting = response.ok && waitingPath(path, playlist)
      if (waiting) {
        response = await fetchPlaylist(waiting, req.headers)
        playlist = forApple(await response.text())
      }
    } catch (e) {
      console.error(`could not read the playlist "${path}": ${e.message}`)
      return res.writeHead(502, CORS).end()
    }
    const headers = { ...CORS }
    for (const name of ['Content-Type', 'Cache-Control', 'Location']) {
      if (response.headers.has(name)) headers[name] = response.headers.get(name)
    }
    const cookies = response.headers.getSetCookie()
    if (cookies.length) headers['Set-Cookie'] = cookies
    res.writeHead(response.status, headers).end(playlist)
  }

  async function handleViewers(req, res, path) {
    if (req.method !== 'GET') return res.writeHead(405, { ...CORS, Allow: 'GET' }).end()
    let count
    try {
      count = await viewers(path)
    } catch (e) {
      console.error(`could not count the viewers of "${path}": ${e.message}`)
      return res.writeHead(502, CORS).end()
    }
    if (count === undefined) return res.writeHead(404, CORS).end()
    res
      .writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ viewers: count }))
  }
}

function preflight(res, methods) {
  res
    .writeHead(204, {
      ...CORS,
      'Access-Control-Allow-Methods': methods,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
    })
    .end()
}

// Undefined when the body is too large or is not JSON.
async function readJson(req) {
  const body = await readBody(req, MAX_JSON_BODY)
  try {
    return JSON.parse(body?.toString('utf8') ?? '')
  } catch {
    return undefined
  }
}

// Undefined when the body goes past `max` bytes.
async function readBody(req, max) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > max) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const isJpeg = (bytes) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
