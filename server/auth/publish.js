import { SimplePool } from 'nostr-tools/pool'

const MAX_RELAYS = 10
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']

// Where the page announced the live: the `relays` tag of its event.
export function relaysOf(event) {
  const urls = event.tags.find((t) => t[0] === 'relays')?.slice(1) ?? []
  return [...new Set(urls.filter(isRelay))].slice(0, MAX_RELAYS)
}

// Plain ws:// only for a relay on this machine, as in local tests.
function isRelay(url) {
  if (typeof url !== 'string') return false
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'wss:' || (protocol === 'ws:' && LOOPBACK.includes(hostname))
  } catch {
    return false
  }
}

// Resolves to the number of relays that accepted the event.
export async function publish(event) {
  const relays = relaysOf(event)
  const pool = new SimplePool()
  try {
    const results = await Promise.allSettled(pool.publish(relays, event, { maxWait: 8000 }))
    return results.filter((result) => result.status === 'fulfilled').length
  } finally {
    pool.destroy()
  }
}
