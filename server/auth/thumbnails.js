// The last frame each live sent, kept in memory: a restart loses them until the next upload.
export class Thumbnails {
  #images = new Map()

  constructor({ maxCount = 200, maxAgeMs = 24 * 60 * 60_000 } = {}) {
    this.maxCount = maxCount
    this.maxAgeMs = maxAgeMs
  }

  get size() {
    return this.#images.size
  }

  put(path, body, now = Date.now()) {
    // Map keeps insertion order: moving the entry to the end keeps the oldest first.
    this.#images.delete(path)
    this.#images.set(path, { body, at: now })
    for (const [key, image] of this.#images) {
      if (this.#images.size <= this.maxCount && now - image.at <= this.maxAgeMs) break
      this.#images.delete(key)
    }
  }

  get(path, now = Date.now()) {
    const image = this.#images.get(path)
    return image && now - image.at <= this.maxAgeMs ? image.body : undefined
  }
}
