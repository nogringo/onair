import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { viewerCounter } from './viewers.js'

const path = `live/${'a'.repeat(64)}/abc123`

// A stand-in for MediaMTX's API, with the readers of each path.
async function mediamtx(t, readers) {
  const requests = []
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    requests.push({ url, authorization: req.headers.authorization })
    const items = readers[url.searchParams.get('path')]
    if (url.pathname !== '/v3/paths/readers/list' || !items) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ itemCount: items.length, pageCount: 1, items }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  return { api: `http://127.0.0.1:${server.address().port}`, requests }
}

test('counts the HLS sessions of a path, not the muxer', async (t) => {
  const { api, requests } = await mediamtx(t, {
    [path]: [
      { type: 'hidden', id: '' },
      { type: 'hlsSession', id: '1' },
      { type: 'hlsSession', id: '2' },
    ],
  })
  const count = viewerCounter({ api, password: 'secret' })
  assert.equal(await count(path), 2)
  assert.equal(requests[0].url.searchParams.get('path'), path)
  assert.equal(requests[0].authorization, `Basic ${Buffer.from('auth:secret').toString('base64')}`)
})

test('knows no count for a path MediaMTX does not have', async (t) => {
  const { api } = await mediamtx(t, {})
  assert.equal(await viewerCounter({ api, password: 'secret' })(path), undefined)
})

test('fails when MediaMTX refuses', async (t) => {
  const server = createServer((req, res) => res.writeHead(401).end())
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const count = viewerCounter({ api: `http://127.0.0.1:${server.address().port}`, password: 'secret' })
  await assert.rejects(count(path), /HTTP 401/)
})
