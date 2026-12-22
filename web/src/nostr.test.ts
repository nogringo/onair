import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { expect, test, vi } from 'vitest'
import { LIVE_KIND, hostOf, increasingTimestamps, isNewer, liveTemplate, liveUrl, naddrOf, now, parseLive, type Live } from './nostr'

const sk = generateSecretKey()
const pubkey = getPublicKey(sk)
const live: Omit<Live, 'createdAt'> = {
  pubkey,
  d: 'abc123',
  title: 'Test',
  streaming: 'https://media.example/live/x/index.m3u8',
  image: 'https://media.example/thumbs/x.jpg',
  starts: 1_700_000_000,
  status: 'live',
  relays: ['wss://a.example', 'wss://b.example'],
}

test('a live event reads back as the live it was made from', () => {
  const event = finalizeEvent(liveTemplate(live), sk)
  expect(parseLive(event)).toEqual({ ...live, createdAt: event.created_at })
})

test('a live names its current viewers until it ends', () => {
  const tag = (state: Omit<Live, 'createdAt'>) => liveTemplate(state).tags.find((t) => t[0] === 'current_participants')
  expect(tag(live)).toBeUndefined()
  expect(tag({ ...live, participants: 0 })).toEqual(['current_participants', '0'])
  expect(tag({ ...live, participants: 12 })).toEqual(['current_participants', '12'])
  expect(tag({ ...live, participants: 12, status: 'ended' })).toBeUndefined()
})

test('a live with no update for an hour reads as ended', () => {
  const at = (age: number) => finalizeEvent({ ...liveTemplate(live), created_at: now() - age }, sk)
  expect(parseLive(at(3500)).status).toBe('live')
  expect(parseLive(at(3700)).status).toBe('ended')
})

test('the host is the p tag with the Host role, or else the author', () => {
  const streamer = getPublicKey(generateSecretKey())
  const signedBy = (tags: string[][]) => finalizeEvent({ kind: LIVE_KIND, created_at: now(), tags, content: '' }, sk)
  expect(hostOf(finalizeEvent(liveTemplate(live), sk))).toBe(pubkey)
  expect(hostOf(signedBy([['p', streamer, '', 'host']]))).toBe(streamer)
  expect(hostOf(signedBy([['p', streamer, '', 'Speaker'], ['p', pubkey, '', 'Host']]))).toBe(pubkey)
  expect(hostOf(signedBy([['p', streamer]]))).toBe(pubkey)
  expect(hostOf(signedBy([['p', nip19.npubEncode(streamer), '', 'Host']]))).toBe(pubkey)
})

test('the newest version wins, and the lowest id breaks a tie', () => {
  const version = (created_at: number, id: string) => ({ created_at, id }) as Event
  expect(isNewer(version(2, 'b'), version(1, 'a'))).toBe(true)
  expect(isNewer(version(1, 'a'), version(2, 'b'))).toBe(false)
  expect(isNewer(version(1, 'a'), version(1, 'b'))).toBe(true)
  expect(isNewer(version(1, 'b'), version(1, 'a'))).toBe(false)
})

test('timestamps keep increasing within the same second', () => {
  const next = increasingTimestamps()
  expect([next(100), next(100), next(100), next(200), next(150)]).toEqual([100, 101, 102, 200, 201])
})

test('an naddr names at most three relays', () => {
  const relays = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example']
  const decoded = nip19.decode(naddrOf(pubkey, 'abc123', relays))
  expect(decoded.type).toBe('naddr')
  expect(decoded.data).toEqual({ kind: LIVE_KIND, pubkey, identifier: 'abc123', relays: relays.slice(0, 3) })
})

test('a live is shared at an address the server sees, or after a # when the site is hosted apart', async () => {
  expect(liveUrl('naddr1abc')).toBe(`${location.origin}/naddr1abc`)

  vi.stubEnv('VITE_MEDIA_URL', 'https://media.example')
  vi.resetModules()
  const apart = await import('./nostr')
  vi.unstubAllEnvs()
  expect(apart.liveUrl('naddr1abc')).toBe(`${location.origin}/#naddr1abc`)
})
