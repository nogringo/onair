import { createServer } from 'node:http'
import { Allowlist, DEFAULT_ALLOWLIST } from './allowlist.js'
import { createHandler } from './app.js'
import { Thumbnails } from './thumbnails.js'

const port = Number(process.env.PORT ?? 8080)

const allowlist = new Allowlist(process.env.ALLOWLIST || DEFAULT_ALLOWLIST)
;(async function follow() {
  await allowlist.refresh()
  setTimeout(follow, allowlist.size ? 10 * 60_000 : 60_000)
})()

createServer(createHandler(allowlist, new Thumbnails())).listen(port, () => console.log(`onair auth listening on :${port}`))
