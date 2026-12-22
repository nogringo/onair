import { readFile } from 'node:fs/promises'

export const DEFAULT_ALLOWLIST = 'https://raw.githubusercontent.com/nogringo/nostr-allowlist/main/pubkeys.txt'

const KEY = /^[0-9a-f]{64}$/

export function parseKeys(text) {
  return new Set(text.split('\n').map((line) => line.trim()).filter((line) => KEY.test(line)))
}

// Keys read from a URL or a file. Holds no key until a first read works, then keeps the last good one.
export class Allowlist {
  #keys = new Set()
  #etag

  constructor(source) {
    this.source = source
  }

  get size() {
    return this.#keys.size
  }

  has(pubkey) {
    return this.#keys.has(pubkey)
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
