import { readFile } from 'node:fs/promises'
import { decode } from 'nostr-tools/nip19'

export const DEFAULT_ALLOWLIST = 'https://raw.githubusercontent.com/nogringo/nostr-allowlist/main/pubkeys.txt'

const KEY = /^[0-9a-f]{64}$/

export function parseKeys(text) {
  return new Set(text.split('\n').map((line) => line.trim()).filter((line) => KEY.test(line)))
}

// Hex keys or npubs, separated by commas or spaces. Logs and skips anything else.
export function parseExtraKeys(text = '') {
  const keys = new Set()
  for (const entry of text.split(/[\s,]+/).filter(Boolean)) {
    const key = KEY.test(entry) ? entry : npubKey(entry)
    if (key) keys.add(key)
    else console.error(`EXTRA_KEYS: "${entry}" is not a hex key or an npub`)
  }
  return keys
}

function npubKey(entry) {
  try {
    const { type, data } = decode(entry)
    return type === 'npub' ? data : undefined
  } catch {
    return undefined
  }
}

// Keys read from a URL or a file, plus `extra` keys that are always allowed. Holds no key from the source
// until a first read works, then keeps the last good one. `size` counts the keys read from the source.
export class Allowlist {
  #keys = new Set()
  #extra
  #etag

  constructor(source, extra = new Set()) {
    this.source = source
    this.#extra = extra
  }

  get size() {
    return this.#keys.size
  }

  has(pubkey) {
    return this.#extra.has(pubkey) || this.#keys.has(pubkey)
  }

  async refresh() {
    try {
      const fresh = await this.#read()
      if (!fresh) return
      const keys = parseKeys(fresh.text)
      if (!keys.size) throw new Error('it names no key')
      if (keys.size !== this.#keys.size) console.log(`allowlist: ${keys.size} keys`)
      this.#keys = keys
      this.#etag = fresh.etag
    } catch (e) {
      console.error(`allowlist not read from ${this.source}: ${e.message}`)
    }
  }

  async #read() {
    if (!/^https?:\/\//.test(this.source)) return { text: await readFile(this.source, 'utf8') }
    const response = await fetch(this.source, {
      headers: this.#etag ? { 'If-None-Match': this.#etag } : {},
      signal: AbortSignal.timeout(30_000),
    })
    if (response.status === 304) return undefined
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return { text: await response.text(), etag: response.headers.get('etag') ?? undefined }
  }
}
