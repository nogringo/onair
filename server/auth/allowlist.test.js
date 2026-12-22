import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Allowlist, parseKeys } from './allowlist.js'

const alice = 'a'.repeat(64)
const bob = 'b'.repeat(64)

test('reads one hex key per line and skips the rest', () => {
  const keys = parseKeys(`${alice}\n\n  ${bob}  \nnot a key\n${'A'.repeat(64)}\n`)
  assert.deepEqual([...keys], [alice, bob])
})

test('holds no key before a first read, then keeps the last good list', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'onair-'))
  t.after(() => rm(folder, { recursive: true }))
  const file = join(folder, 'pubkeys.txt')
  const list = new Allowlist(file)
  t.mock.method(console, 'error', () => {})
  t.mock.method(console, 'log', () => {})

  await list.refresh()
  assert.equal(list.size, 0)

  await writeFile(file, `${alice}\n`)
  await list.refresh()
  assert.ok(list.has(alice))

  await writeFile(file, 'garbage\n')
  await list.refresh()
  assert.ok(list.has(alice))

  await rm(file)
  await list.refresh()
  assert.ok(list.has(alice))
})

test('downloads the list and asks again with its etag', async (t) => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.headers['if-none-match'])
    if (req.headers['if-none-match'] === '"v1"') return res.writeHead(304).end()
    res.writeHead(200, { ETag: '"v1"' }).end(`${alice}\n`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  t.mock.method(console, 'log', () => {})

  const list = new Allowlist(`http://127.0.0.1:${server.address().port}/pubkeys.txt`)
  await list.refresh()
  await list.refresh()
  assert.deepEqual(seen, [undefined, '"v1"'])
  assert.ok(list.has(alice))
  assert.ok(!list.has(bob))
})
