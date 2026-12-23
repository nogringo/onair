import { expect, test } from 'vitest'
import { fit } from './steady'

const FRAME = { width: 1920, height: 1080 }

test('fills the frame when the proportions are the same', () => {
  expect(fit({ width: 1280, height: 720 }, FRAME)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
})

test('leaves bands on the sides of a narrower picture', () => {
  expect(fit({ width: 1000, height: 700 }, FRAME)).toEqual({ x: 188, y: 0, width: 1543, height: 1080 })
})

test('leaves bands above and below a wider picture', () => {
  expect(fit({ width: 1920, height: 540 }, FRAME)).toEqual({ x: 0, y: 270, width: 1920, height: 540 })
})

test('turns a camera inside the frame it started with', () => {
  expect(fit({ width: 720, height: 1280 }, { width: 1280, height: 720 })).toEqual({ x: 437, y: 0, width: 405, height: 720 })
})
