import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Thumbnails } from './thumbnails.js'

const image = (text) => Buffer.from(text)

test('keeps the last image of each path', () => {
  const thumbnails = new Thumbnails()
  thumbnails.put('live/a/1', image('one'))
  thumbnails.put('live/a/1', image('two'))
  assert.equal(thumbnails.get('live/a/1').toString(), 'two')
  assert.equal(thumbnails.get('live/b/1'), undefined)
})

test('forgets the least recently updated path past the limit', () => {
  const thumbnails = new Thumbnails({ maxCount: 2 })
  thumbnails.put('live/a/1', image('a'), 1)
  thumbnails.put('live/b/1', image('b'), 2)
  thumbnails.put('live/a/1', image('a2'), 3)
  thumbnails.put('live/c/1', image('c'), 4)
  assert.equal(thumbnails.size, 2)
  assert.equal(thumbnails.get('live/b/1', 4), undefined)
  assert.equal(thumbnails.get('live/a/1', 4).toString(), 'a2')
})

test('forgets images older than the maximum age', () => {
  const thumbnails = new Thumbnails({ maxAgeMs: 100 })
  thumbnails.put('live/a/1', image('a'), 0)
  assert.equal(thumbnails.get('live/a/1', 100).toString(), 'a')
  assert.equal(thumbnails.get('live/a/1', 101), undefined)
  thumbnails.put('live/b/1', image('b'), 200)
  assert.equal(thumbnails.size, 1)
})
