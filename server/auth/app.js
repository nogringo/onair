import { STREAM_PATH, authorize, validToken } from './authorize.js'

const MAX_AUTH_BODY = 64 * 1024
export const MAX_THUMBNAIL = 256 * 1024
const ALLOWED_PATH = /^\/allowed\/([0-9a-f]{64})$/
const THUMBNAIL_PATH = /^\/thumbs\/(live\/[0-9a-f]{64}\/[A-Za-z0-9_-]{1,64})\.jpg$/
const CORS = { 'Access-Control-Allow-Origin': '*' }

// `allowlist` needs `size` and `has(pubkey)`.
export function createHandler(allowlist, thumbnails) {
  return async (req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')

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

    if (req.method !== 'POST' || pathname !== '/auth') return res.writeHead(404).end()

    const body = await readBody(req, MAX_AUTH_BODY)
    let request = {}
    try {
      request = JSON.parse(body?.toString('utf8') ?? '')
    } catch {}

    const allowed = authorize(request, (pubkey) => allowlist.has(pubkey))
    if (!allowed && request.action === 'publish') {
      console.log(`refused publish on "${request.path}" from ${request.ip}`)
    }
    res.writeHead(allowed ? 200 : 401).end()
  }

  async function handleThumbnail(req, res, path, pathname) {
    if (req.method === 'OPTIONS') {
      res
        .writeHead(204, {
          ...CORS,
          'Access-Control-Allow-Methods': 'GET, PUT',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
        })
        .end()
      return
    }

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
