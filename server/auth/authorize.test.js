import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { authorize, validToken } from './authorize.js'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const path = `live/${pubkey}/abc123`
const now = Math.floor(Date.now() / 1000)

function token({ key = sk, kind = 27235, url = `https://media.example/${path}/whip`, method = 'POST', createdAt = now } = {}) {
  const event = finalizeEvent(
    { kind, created_at: createdAt, content: '', tags: [['u', url], ['method', method]] },
    key,
  )
  return Buffer.from(JSON.stringify(event)).toString('base64')
}

const publish = (overrides = {}) => ({ action: 'publish', protocol: 'webrtc', path, token: token(), ...overrides })
const everyone = () => true
const nobody = () => false

test('accepts a publish signed by the owner of the path', () => {
  assert.equal(authorize(publish(), everyone), true)
})

test('refuses a publish by a key that is not on the allowlist', () => {
  assert.equal(authorize(publish(), (key) => key !== pubkey), false)
})

test('lets anyone read over HLS, even with an empty allowlist', () => {
  assert.equal(authorize({ action: 'read', protocol: 'hls', path }, nobody), true)
})

test('refuses reads over WebRTC', () => {
  assert.equal(authorize({ action: 'read', protocol: 'webrtc', path }, everyone), false)
})

test('accepts the token with the NIP-98 scheme prefix', () => {
  assert.equal(authorize(publish({ token: 'Nostr ' + token() }), everyone), true)
})

test('refuses a publish without a token', () => {
  assert.equal(authorize(publish({ token: '' }), everyone), false)
})

test('refuses a publish signed by someone else', () => {
  assert.equal(authorize(publish({ token: token({ key: generateSecretKey() }) }), everyone), false)
})

test('refuses a token made for another stream', () => {
  assert.equal(authorize(publish({ token: token({ url: `https://media.example/live/${pubkey}/other/whip` }) }), everyone), false)
})

test('accepts a token the person took minutes to approve', () => {
  assert.equal(authorize(publish({ token: token({ createdAt: now - 9 * 60 }) }), everyone), true)
})

test('refuses an expired token', () => {
  assert.equal(authorize(publish({ token: token({ createdAt: now - 11 * 60 }) }), everyone), false)
})

test('refuses a token from the future, past a small clock difference', () => {
  assert.equal(authorize(publish({ token: token({ createdAt: now + 50 }) }), everyone), true)
  assert.equal(authorize(publish({ token: token({ createdAt: now + 90 }) }), everyone), false)
})

test('refuses a token with the wrong kind or method', () => {
  assert.equal(authorize(publish({ token: token({ kind: 1 }) }), everyone), false)
  assert.equal(authorize(publish({ token: token({ method: 'DELETE' }) }), everyone), false)
})

test('refuses a tampered event', () => {
  const event = JSON.parse(Buffer.from(token(), 'base64').toString())
  event.created_at += 1
  assert.equal(authorize(publish({ token: Buffer.from(JSON.stringify(event)).toString('base64') }), everyone), false)
})

test('refuses paths outside live/<pubkey>/<id>', () => {
  assert.equal(authorize(publish({ path: 'mystream' }), everyone), false)
  assert.equal(authorize(publish({ path: `live/${pubkey}` }), everyone), false)
})

test('refuses other protocols and actions', () => {
  assert.equal(authorize(publish({ protocol: 'rtmp' }), everyone), false)
  assert.equal(authorize({ action: 'api' }, everyone), false)
})

test('checks the method and path of a token for another request', () => {
  const url = `https://media.example/thumbs/${path}.jpg`
  const expected = { pubkey, method: 'PUT', path: `/thumbs/${path}.jpg` }
  assert.equal(validToken('Nostr ' + token({ url, method: 'PUT' }), expected), true)
  assert.equal(validToken(token({ url }), expected), false)
  assert.equal(validToken(token({ method: 'PUT' }), expected), false)
})
