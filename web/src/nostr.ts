import { SimplePool } from 'nostr-tools/pool'
import * as nip19 from 'nostr-tools/nip19'
import type { Event, EventTemplate, VerifiedEvent } from 'nostr-tools/pure'
import { MEDIA_URL, PROFILE_RELAYS, RELAYS } from './config'
import { t } from './i18n'

export const pool = new SimplePool()

export const LIVE_KIND = 30311
export const CHAT_KIND = 1311
const STALE_AFTER = 60 * 60

export const now = () => Math.floor(Date.now() / 1000)

// NIP-01: on equal created_at, the lowest id wins.
export const isNewer = (a: Event, b: Event) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)

// Two versions of an addressable event with the same created_at tie, and the tie may go to the older one.
export function increasingTimestamps(): (at: number) => number {
  let last = 0
  return (at) => (last = Math.max(at, last + 1))
}

export async function publish(relays: string[], event: VerifiedEvent): Promise<void> {
  await Promise.any(pool.publish(relays, event, { maxWait: 8000 }))
}

export function unique(...lists: string[][]): string[] {
  return [...new Set(lists.flat())]
}

export interface Live {
  pubkey: string
  d: string
  title: string
  streaming?: string
  recording?: string
  image?: string
  starts?: number
  ends?: number
  status: 'planned' | 'live' | 'ended'
  participants?: number
  relays: string[]
  createdAt: number
}

export function liveTemplate(live: Omit<Live, 'createdAt'>): EventTemplate {
  const tags = [
    ['d', live.d],
    ['title', live.title],
    ['status', live.status],
    ['p', live.pubkey, '', 'Host'],
    ['relays', ...live.relays],
    ['alt', `Live: ${live.title}`],
  ]
  if (live.streaming) tags.push(['streaming', live.streaming])
  if (live.image) tags.push(['image', live.image])
  if (live.starts) tags.push(['starts', String(live.starts)])
  if (live.ends) tags.push(['ends', String(live.ends)])
  if (live.status === 'live' && live.participants !== undefined) {
    tags.push(['current_participants', String(live.participants)])
  }
  return { kind: LIVE_KIND, created_at: now(), tags, content: '' }
}

export function parseLive(event: Event): Live {
  const tag = (name: string) => event.tags.find((t) => t[0] === name)
  const number = (name: string) => Number(tag(name)?.[1]) || undefined
  let status = (tag('status')?.[1] ?? 'ended') as Live['status']
  if (status === 'live' && now() - event.created_at > STALE_AFTER) status = 'ended'
  return {
    pubkey: event.pubkey,
    d: tag('d')?.[1] ?? '',
    title: tag('title')?.[1] || t.untitled,
    streaming: tag('streaming')?.[1],
    recording: tag('recording')?.[1],
    image: tag('image')?.[1],
    starts: number('starts'),
    ends: number('ends'),
    status,
    relays: tag('relays')?.slice(1) ?? [],
    createdAt: event.created_at,
  }
}

// NIP-53: a service may sign the live and name the streamer in a p tag with the Host role.
export function hostOf(event: Event): string {
  const host = event.tags.find((t) => t[0] === 'p' && t[3]?.toLowerCase() === 'host' && /^[0-9a-f]{64}$/.test(t[1]))
  return host?.[1] ?? event.pubkey
}

export const addressOf = (pubkey: string, d: string) => `${LIVE_KIND}:${pubkey}:${d}`

export const naddrOf = (pubkey: string, d: string, relays: string[]) =>
  nip19.naddrEncode({ kind: LIVE_KIND, pubkey, identifier: d, relays: relays.slice(0, 3) })

// Link previews never see what follows a #, so the server answers at /naddr1... with the live's title and picture.
// A site hosted apart from it, as static files, has only the #.
export const liveUrl = (naddr: string) =>
  MEDIA_URL === location.origin ? `${location.origin}/${naddr}` : `${location.origin}${location.pathname}#${naddr}`

export function chatTemplate(address: string, content: string, relay = ''): EventTemplate {
  return { kind: CHAT_KIND, created_at: now(), tags: [['a', address, relay, 'root']], content }
}

// NIP-65 write relays, so followers of a logged-in user find the live where they look.
export async function writeRelays(pubkey: string): Promise<string[]> {
  const list = await pool.get(unique(RELAYS, PROFILE_RELAYS), { kinds: [10002], authors: [pubkey] }, { maxWait: 3000 })
  if (!list) return []
  return list.tags
    .filter((t) => t[0] === 'r' && t[1]?.startsWith('wss://') && (!t[2] || t[2] === 'write'))
    .map((t) => t[1].replace(/\/+$/, ''))
    .slice(0, 4)
}

export interface Profile {
  name?: string
  picture?: string
}

const profiles = new Map<string, Profile>()
// No relay had these profiles, or none answered: when to ask again.
const askAgainAt = new Map<string, number>()
const ASK_AGAIN_AFTER_MS = 60_000
const queued = new Set<string>()
const listeners = new Set<() => void>()
let flushTimer: number | undefined

export function profile(pubkey: string): Profile | undefined {
  if (!profiles.has(pubkey) && !queued.has(pubkey) && (askAgainAt.get(pubkey) ?? 0) <= Date.now()) {
    queued.add(pubkey)
    flushTimer ??= window.setTimeout(flushProfiles, 250)
  }
  return profiles.get(pubkey)
}

export function onProfiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function displayName(pubkey: string): string {
  const name = profile(pubkey)?.name?.trim()
  if (name) return name
  const npub = nip19.npubEncode(pubkey)
  return `${npub.slice(0, 10)}...${npub.slice(-4)}`
}

async function flushProfiles() {
  flushTimer = undefined
  const authors = [...queued]
  const events = await pool
    .querySync(unique(RELAYS, PROFILE_RELAYS), { kinds: [0], authors }, { maxWait: 4000 })
    .catch(() => [] as Event[])
  const newest = new Map<string, Event>()
  for (const event of events) {
    const known = newest.get(event.pubkey)
    if (!known || known.created_at < event.created_at) newest.set(event.pubkey, event)
  }
  for (const pubkey of authors) {
    queued.delete(pubkey)
    const event = newest.get(pubkey)
    if (!event) {
      askAgainAt.set(pubkey, Date.now() + ASK_AGAIN_AFTER_MS)
      continue
    }
    let parsed: Profile = {}
    try {
      const content = JSON.parse(event.content)
      parsed = { name: content.display_name || content.name, picture: content.picture }
    } catch {}
    profiles.set(pubkey, parsed)
  }
  listeners.forEach((listener) => listener())
}
