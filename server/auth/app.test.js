import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { getToken } from 'nostr-tools/nip98'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { MAX_THUMBNAIL, createHandler } from './app.js'
import { Thumbnails } from './thumbnails.js'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const path = `/thumbs/live/${pubkey}/abc123.jpg`
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

async function start(t, allowed = [pubkey]) {
  const allowlist = { size: allowed.length, has: (key) => allowed.includes(key) }
  const server = createServer(createHandler(allowlist, new Thumbnails()))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  t.mock.method(console, 'log', () => {})
  return `http://127.0.0.1:${server.address().port}`
}

const sign = (key) => (template) => finalizeEvent(template, key)

async function put(base, { key = sk, method = 'PUT', body = jpeg, type = 'image/jpeg' } = {}) {
  const url = `${base}${path}`
  const authorization = await getToken(url, method, sign(key), true)
  return fetch(url, { method: 'PUT', headers: { Authorization: authorization, 'Content-Type': type }, body })
}

test('stores a thumbnail sent by the owner of the live and serves it', async (t) => {
  const base = await start(t)
  assert.equal((await fetch(`${base}${path}`)).status, 404)
  assert.equal((await put(base)).status, 204)
  const response = await fetch(`${base}${path}?v=1`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg)
})

test('refuses a thumbnail from someone else, for another method, or from a key off the list', async (t) => {
  const base = await start(t)
  assert.equal((await put(base, { key: generateSecretKey() })).status, 401)
  assert.equal((await put(base, { method: 'POST' })).status, 401)
  assert.equal((await fetch(`${base}${path}`, { method: 'PUT', body: jpeg })).status, 401)

  const closed = await start(t, [])
  assert.equal((await put(closed)).status, 401)
})

test('refuses what is not a small JPEG', async (t) => {
  const base = await start(t)
  assert.equal((await put(base, { type: 'image/png' })).status, 415)
  assert.equal((await put(base, { body: Buffer.from('<svg/>') })).status, 415)
  const large = Buffer.concat([jpeg, Buffer.alloc(MAX_THUMBNAIL)])
  assert.equal((await put(base, { body: large })).status, 413)
})

test('answers which keys may stream', async (t) => {
  const base = await start(t)
  assert.deepEqual(await (await fetch(`${base}/allowed/${pubkey}`)).json(), { allowed: true })
  assert.deepEqual(await (await fetch(`${base}/allowed/${'b'.repeat(64)}`)).json(), { allowed: false })
  assert.equal((await fetch(`${await start(t, [])}/allowed/${pubkey}`)).status, 503)
})

test('answers MediaMTX on /auth', async (t) => {
  const base = await start(t)
  const ask = (body) => fetch(`${base}/auth`, { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await ask({ action: 'read', protocol: 'hls', path: `live/${pubkey}/abc123` })).status, 200)
  assert.equal((await ask({ action: 'read', protocol: 'webrtc', path: `live/${pubkey}/abc123` })).status, 401)
  assert.equal((await fetch(`${base}/auth`)).status, 404)
})
