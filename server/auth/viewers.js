// MediaMTX gives each HLS player a session of its own, which closes after 30 seconds without a request.
const SESSION = 'hlsSession'
const ALL_READERS = 100_000

// `api` is MediaMTX's control API. It asks the auth service about each call, which accepts only `password`.
export function viewerCounter({ api, password }) {
  const authorization = `Basic ${Buffer.from(`auth:${password}`).toString('base64')}`

  // Resolves to undefined when MediaMTX has no stream at `path`.
  return async (path) => {
    const url = `${api}/v3/paths/readers/list?path=${encodeURIComponent(path)}&itemsPerPage=${ALL_READERS}`
    const response = await fetch(url, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(5000) })
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const { items } = await response.json()
    return items.filter((reader) => reader.type === SESSION).length
  }
}
