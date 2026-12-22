// The last value each live sent, kept in memory: a restart loses them.
export class Latest {
  #values = new Map()

  constructor({ maxCount = 200, maxAgeMs = 24 * 60 * 60_000 } = {}) {
    this.maxCount = maxCount
    this.maxAgeMs = maxAgeMs
  }

  get size() {
    return this.#values.size
  }

  put(path, value, now = Date.now()) {
    // Map keeps insertion order: moving the entry to the end keeps the oldest first.
    this.#values.delete(path)
    this.#values.set(path, { value, at: now })
    for (const [key, entry] of this.#values) {
      if (this.#values.size <= this.maxCount && now - entry.at <= this.maxAgeMs) break
      this.#values.delete(key)
    }
  }

  get(path, now = Date.now()) {
    const entry = this.#values.get(path)
    return entry && now - entry.at <= this.maxAgeMs ? entry.value : undefined
  }

  delete(path) {
    this.#values.delete(path)
  }
}
