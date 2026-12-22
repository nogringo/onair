import { test } from 'node:test'
import assert from 'node:assert/strict'
import { relaysOf } from './publish.js'

test('sends an event to the wss relays of its relays tag, ten at most', () => {
  const relays = Array.from({ length: 12 }, (_, i) => `wss://r${i}.example`)
  const event = { tags: [['d', 'x'], ['relays', 'ws://plain.example', 'https://web.example', ...relays, 'wss://r0.example']] }
  assert.deepEqual(relaysOf(event), relays.slice(0, 10))
  assert.deepEqual(relaysOf({ tags: [] }), [])
})
