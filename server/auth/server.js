import { createServer } from 'node:http'
import { Allowlist, DEFAULT_ALLOWLIST } from './allowlist.js'
import { createHandler } from './app.js'
import { Latest } from './latest.js'
import { publish } from './publish.js'

const port = Number(process.env.PORT ?? 8080)

const allowlist = new Allowlist(process.env.ALLOWLIST || DEFAULT_ALLOWLIST)
;(async function follow() {
  await allowlist.refresh()
  setTimeout(follow, allowlist.size ? 10 * 60_000 : 60_000)
})()

const handler = createHandler({ allowlist, thumbnails: new Latest(), endings: new Latest(), publish })
createServer(handler).listen(port, () => console.log(`onair auth listening on :${port}`))
