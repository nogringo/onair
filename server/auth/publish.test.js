import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relaysOf } from './publish.js'

test('sends an event to the wss relays of its relays tag, ten at most', () => {
  const relays = Array.from({ length: 12 }, (_, i) => `wss://r${i}.example`)
  const event = { tags: [['d', 'x'], ['relays', 'ws://plain.example', 'https://web.example', ...relays, 'wss://r0.example']] }
  assert.deepEqual(relaysOf(event), relays.slice(0, 10))
  assert.deepEqual(relaysOf({ tags: [] }), [])
})

test('takes plain ws relays only on this machine', () => {
  const local = ['ws://localhost:7777', 'ws://127.0.0.1:7777/', 'ws://[::1]:7777']
  const event = { tags: [['relays', ...local, 'ws://localhost.example', 'ws://10.0.0.2:7777', 'wss://']] }
  assert.deepEqual(relaysOf(event), local)
})
