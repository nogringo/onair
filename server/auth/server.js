import { createServer } from 'node:http'
import { authorize } from './authorize.js'

const port = Number(process.env.PORT ?? 8080)
const MAX_BODY = 64 * 1024

createServer(async (req, res) => {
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

  const allowed = authorize(request)
  if (!allowed && request.action === 'publish') {
    console.log(`refused publish on "${request.path}" from ${request.ip}`)
  }
  res.writeHead(allowed ? 200 : 401).end()
}).listen(port, () => console.log(`onair auth listening on :${port}`))
