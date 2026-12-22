import { createServer } from 'node:http'
import { Allowlist, DEFAULT_ALLOWLIST } from './allowlist.js'
import { authorize } from './authorize.js'

const port = Number(process.env.PORT ?? 8080)
const MAX_BODY = 64 * 1024
const ALLOWED_PATH = /^\/allowed\/([0-9a-f]{64})$/
const CORS = { 'Access-Control-Allow-Origin': '*' }

const allowlist = new Allowlist(process.env.ALLOWLIST || DEFAULT_ALLOWLIST)
;(async function follow() {
  await allowlist.refresh()
  setTimeout(follow, allowlist.size ? 10 * 60_000 : 60_000)
})()

createServer(async (req, res) => {
  const asked = req.method === 'GET' && ALLOWED_PATH.exec(req.url ?? '')?.[1]
  if (asked) {
    if (!allowlist.size) {
      res.writeHead(503, CORS).end()
      return
    }
    res
      .writeHead(200, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ allowed: allowlist.has(asked) }))
    return
  }

  if (req.method !== 'POST' || req.url !== '/auth') {
    res.writeHead(404).end()
    return
  }

  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > MAX_BODY) {
      res.writeHead(413).end()
      return
    }
  }

  let request = {}
  try {
    request = JSON.parse(body)
  } catch {}

  const allowed = authorize(request, (pubkey) => allowlist.has(pubkey))
  if (!allowed && request.action === 'publish') {
    console.log(`refused publish on "${request.path}" from ${request.ip}`)
  }
  res.writeHead(allowed ? 200 : 401).end()
}).listen(port, () => console.log(`onair auth listening on :${port}`))
