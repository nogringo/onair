import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { Allowlist, DEFAULT_ALLOWLIST, parseExtraKeys } from './allowlist.js'
import { createHandler } from './app.js'
import { Latest } from './latest.js'
import { playlistFetcher } from './playlist.js'
import { publish } from './publish.js'
import { viewerCounter } from './viewers.js'

const port = Number(process.env.PORT ?? 8080)
const mediamtxApi = process.env.MEDIAMTX_API ?? 'http://127.0.0.1:9997'
const mediamtxHls = process.env.MEDIAMTX_HLS ?? 'http://127.0.0.1:8888'

const allowlist = new Allowlist(process.env.ALLOWLIST || DEFAULT_ALLOWLIST, parseExtraKeys(process.env.EXTRA_KEYS))
;(async function follow() {
  await allowlist.refresh()
  setTimeout(follow, allowlist.size ? 10 * 60_000 : 60_000)
})()

const apiPassword = randomBytes(24).toString('base64url')
const viewers = viewerCounter({ api: mediamtxApi, password: apiPassword })

const handler = createHandler({
  allowlist,
  thumbnails: new Latest(),
  endings: new Latest(),
  publish,
  viewers,
  fetchPlaylist: playlistFetcher(mediamtxHls),
  apiPassword,
})
createServer(handler).listen(port, () => console.log(`onair auth listening on :${port}`))
