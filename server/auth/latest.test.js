import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Latest } from './latest.js'

const value = (text) => Buffer.from(text)

test('keeps the last value of each path', () => {
  const latest = new Latest()
  latest.put('live/a/1', value('one'))
  latest.put('live/a/1', value('two'))
  assert.equal(latest.get('live/a/1').toString(), 'two')
  assert.equal(latest.get('live/b/1'), undefined)
})

test('forgets the least recently updated path past the limit', () => {
  const latest = new Latest({ maxCount: 2 })
  latest.put('live/a/1', value('a'), 1)
  latest.put('live/b/1', value('b'), 2)
  latest.put('live/a/1', value('a2'), 3)
  latest.put('live/c/1', value('c'), 4)
  assert.equal(latest.size, 2)
  assert.equal(latest.get('live/b/1', 4), undefined)
  assert.equal(latest.get('live/a/1', 4).toString(), 'a2')
})

test('forgets values older than the maximum age', () => {
  const latest = new Latest({ maxAgeMs: 100 })
  latest.put('live/a/1', value('a'), 0)
  assert.equal(latest.get('live/a/1', 100).toString(), 'a')
  assert.equal(latest.get('live/a/1', 101), undefined)
  latest.put('live/b/1', value('b'), 200)
  assert.equal(latest.size, 1)
})

test('forgets a path on demand', () => {
  const latest = new Latest()
  latest.put('live/a/1', value('a'))
  latest.delete('live/a/1')
  assert.equal(latest.get('live/a/1'), undefined)
  assert.equal(latest.size, 0)
})
