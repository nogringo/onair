import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { naddrEncode } from 'nostr-tools/nip19'
import { getToken } from 'nostr-tools/nip98'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { MAX_THUMBNAIL, createHandler } from './app.js'
import { Latest } from './latest.js'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const path = `/thumbs/live/${pubkey}/abc123.jpg`
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

const apiPassword = 'api-secret'

async function start(t, { allowed = [pubkey], published = [], viewers = async () => 0, fetchPlaylist } = {}) {
  const allowlist = { size: allowed.length, has: (key) => allowed.includes(key) }
  const publish = async (event) => published.push(event)
  const handler = createHandler({
    allowlist,
    thumbnails: new Latest(),
    endings: new Latest(),
    publish,
    viewers,
    fetchPlaylist,
    apiPassword,
  })
  const server = createServer(handler)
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

  const closed = await start(t, { allowed: [] })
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
  assert.equal((await fetch(`${await start(t, { allowed: [] })}/allowed/${pubkey}`)).status, 503)
})

test('answers MediaMTX on /auth', async (t) => {
  const base = await start(t)
  const ask = (body) => fetch(`${base}/auth`, { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await ask({ action: 'read', protocol: 'hls', path: `live/${pubkey}/abc123` })).status, 200)
  assert.equal((await ask({ action: 'read', protocol: 'webrtc', path: `live/${pubkey}/abc123` })).status, 401)
  assert.equal((await fetch(`${base}/auth`)).status, 404)
})

test('opens MediaMTX API only to the auth service password', async (t) => {
  const base = await start(t)
  const ask = (body) => fetch(`${base}/auth`, { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await ask({ action: 'api', user: 'auth', password: apiPassword })).status, 200)
  assert.equal((await ask({ action: 'api', user: 'auth', password: 'guess' })).status, 401)
  assert.equal((await ask({ action: 'api' })).status, 401)
  assert.equal((await ask({ action: 'metrics', password: apiPassword })).status, 401)
})

test('says how many people watch a live', async (t) => {
  const asked = []
  const counts = { [`live/${pubkey}/abc123`]: 3 }
  const base = await start(t, { viewers: async (path) => (asked.push(path), counts[path]) })
  const response = await fetch(`${base}/viewers/live/${pubkey}/abc123`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.deepEqual(await response.json(), { viewers: 3 })
  assert.equal((await fetch(`${base}/viewers/live/${pubkey}/other`)).status, 404)
  assert.deepEqual(asked, [`live/${pubkey}/abc123`, `live/${pubkey}/other`])
  assert.equal((await fetch(`${base}/viewers/live/${pubkey}/abc123`, { method: 'POST' })).status, 405)
  assert.equal((await fetch(`${base}/viewers/live/nobody/abc123`)).status, 404)
})

test('answers 502 when MediaMTX cannot count the viewers', async (t) => {
  const base = await start(t, { viewers: async () => Promise.reject(new Error('down')) })
  t.mock.method(console, 'error', () => {})
  assert.equal((await fetch(`${base}/viewers/live/${pubkey}/abc123`)).status, 502)
})

const live = `live/${pubkey}/abc123`

function ending({ key = sk, d = 'abc123', status = 'ended', created_at = 1000, extra = [] } = {}) {
  const tags = [['d', d], ['status', status], ['relays', 'wss://relay.example'], ...extra]
  return finalizeEvent({ kind: 30311, created_at, content: '', tags }, key)
}

const sendEnding = (base, body) =>
  fetch(`${base}/ended/${live}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const stop = (base) => fetch(`${base}/stopped/${live}`, { method: 'POST' })

test('publishes the ended event a page left once its stream stops, and only once', async (t) => {
  const published = []
  const base = await start(t, { published })
  const event = ending()
  assert.equal((await sendEnding(base, event)).status, 204)
  assert.equal(published.length, 0)
  assert.equal((await stop(base)).status, 204)
  assert.deepEqual(published.map((e) => e.id), [event.id])
  assert.equal((await stop(base)).status, 204)
  assert.equal(published.length, 1)
})

test('keeps the newest ended event of a live', async (t) => {
  const published = []
  const base = await start(t, { published })
  const newer = ending({ created_at: 2000 })
  await sendEnding(base, newer)
  await sendEnding(base, ending({ created_at: 1000 }))
  await stop(base)
  assert.deepEqual(published.map((e) => e.id), [newer.id])
})

test('refuses an event that does not end this live, or comes from a key off the list', async (t) => {
  const base = await start(t)
  assert.equal((await sendEnding(base, ending({ key: generateSecretKey() }))).status, 400)
  assert.equal((await sendEnding(base, ending({ d: 'other' }))).status, 400)
  assert.equal((await sendEnding(base, ending({ status: 'live' }))).status, 400)
  assert.equal((await sendEnding(base, { ...ending(), content: 'forged' })).status, 400)
  assert.equal((await sendEnding(base, null)).status, 400)
  assert.equal((await sendEnding(await start(t, { allowed: [] }), ending())).status, 400)
})

const naddr = naddrEncode({ kind: 30311, pubkey, identifier: 'abc123', relays: ['wss://relay.example'] })
const image = `https://onair.example/thumbs/${live}.jpg?v=1`

test('gives link previews the title and picture of a live while it is on', async (t) => {
  const base = await start(t)
  await sendEnding(base, ending({ extra: [['title', 'Speedrun'], ['image', image]] }))
  const response = await fetch(`${base}/${naddr}`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8')
  const page = await response.text()
  assert.ok(page.includes('<meta property="og:title" content="Speedrun" />'))
  assert.ok(page.includes(`<meta property="og:image" content="${image}" />`))
  assert.ok(page.includes('content="summary_large_image"'))
  assert.ok(page.includes(`content="0; url=/#${naddr}"`))

  await stop(base)
  const after = await (await fetch(`${base}/${naddr}`)).text()
  assert.ok(!after.includes('Speedrun') && !after.includes('og:image'))
  assert.ok(after.includes(`content="0; url=/#${naddr}"`))
})

test('escapes what the streamer wrote in a link preview', async (t) => {
  const base = await start(t)
  const title = `"><script>alert('1')</script>&`
  await sendEnding(base, ending({ extra: [['title', title], ['image', 'javascript:alert(1)']] }))
  const response = await fetch(`${base}/${naddr}`)
  const page = await response.text()
  assert.ok(!page.includes('<script'))
  assert.ok(page.includes('&quot;&gt;&lt;script&gt;alert(&#39;1&#39;)&lt;/script&gt;&amp;'))
  assert.ok(!page.includes('og:image'))
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/)
})

test('sends any other naddr on to the site, and nothing else', async (t) => {
  const base = await start(t)
  await sendEnding(base, ending({ extra: [['title', 'Speedrun']] }))
  const article = naddrEncode({ kind: 30023, pubkey, identifier: 'abc123' })
  for (const other of [article, 'naddr1broken']) {
    const page = await (await fetch(`${base}/${other}`)).text()
    assert.ok(page.includes(`url=/#${other}`))
    assert.ok(!page.includes('Speedrun'))
  }
  assert.equal((await fetch(`${base}/naddr1%22%3E`)).status, 404)
  assert.equal((await fetch(`${base}/${naddr}`, { method: 'POST' })).status, 405)
  const head = await fetch(`${base}/${naddr}`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('corrects the playlists of a live for Apple, and passes redirects and cookies on', async (t) => {
  const asked = []
  const answers = [
    new Response(null, { status: 302, headers: { Location: '/live/next', 'Set-Cookie': 'cookieCheck=1; Secure' } }),
    new Response('#EXTM3U\n#EXT-X-STREAM-INF:CODECS="opus"\n', { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } }),
    new Response('gone', { status: 404 }),
  ]
  const base = await start(t, {
    fetchPlaylist: async (path) => {
      asked.push(path)
      return answers.shift()
    },
  })
  const url = `${base}/live/${pubkey}/abc123/index.m3u8?session=1`

  const redirect = await fetch(url, { redirect: 'manual' })
  assert.equal(redirect.status, 302)
  assert.equal(redirect.headers.get('location'), '/live/next')
  assert.deepEqual(redirect.headers.getSetCookie(), ['cookieCheck=1; Secure'])

  const playlist = await fetch(url)
  assert.equal(playlist.headers.get('content-type'), 'application/vnd.apple.mpegurl')
  assert.match(await playlist.text(), /CODECS="Opus"/)

  assert.equal((await fetch(url)).status, 404)
  assert.equal((await fetch(url, { method: 'POST' })).status, 405)
  assert.equal((await fetch(`${base}/live/${pubkey}/abc123/seg1.mp4`)).status, 404)
  assert.deepEqual(asked, Array(3).fill(`/live/${pubkey}/abc123/index.m3u8?session=1`))
})

test('waits for a segment that Apple can play when a live just started', async (t) => {
  const asked = []
  const segment = (number) => `#EXTINF:2.00000,\nab_video1_seg${number}.mp4\n`
  const start7 = `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:7\n${segment(7)}`
  const base = await start(t, {
    fetchPlaylist: async (path) => {
      asked.push(path)
      return new Response(path.includes('_HLS_msn=9') ? start7 + segment(8) : start7)
    },
  })
  const path = `/live/${pubkey}/abc123/video1_stream.m3u8`
  const response = await fetch(`${base}${path}?session=1`)
  assert.equal(await response.text(), `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:8\n${segment(8)}`)
  assert.deepEqual(asked, [`${path}?session=1`, `${path}?session=1&_HLS_msn=9`])
})

test('answers 502 when MediaMTX does not give the playlist', async (t) => {
  t.mock.method(console, 'error', () => {})
  const base = await start(t, { fetchPlaylist: async () => Promise.reject(new Error('down')) })
  assert.equal((await fetch(`${base}/live/${pubkey}/abc123/index.m3u8`)).status, 502)
})
