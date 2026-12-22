import { SimplePool } from 'nostr-tools/pool'

const MAX_RELAYS = 10

// Where the page announced the live: the `relays` tag of its event.
export function relaysOf(event) {
  const urls = event.tags.find((t) => t[0] === 'relays')?.slice(1) ?? []
  return [...new Set(urls.filter((url) => typeof url === 'string' && /^wss:\/\/[^\s/]+/.test(url)))].slice(0, MAX_RELAYS)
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
