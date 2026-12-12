import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  clip,
  demo,
  mainClips,
  mainEnd,
  replaceMain,
  freeTrack,
  active,
  sizeOf,
  timeString,
  valueAt,
} from '../src/model.ts'

test('demo starts on its first video and both editable titles', () => {
  const p = demo()
  assert.equal(mainEnd(p), 24)
  assert.equal(p.clips.filter((c) => active(c, 3) && c.kind === 'text').length, 2)
  assert.ok(mainClips(p).every((c) => p.assets.some((a) => a.id === c.assetId && a.duration >= c.duration)))
})
test('ripple after deletion and reordering preserves all non-main tracks', () => {
  const p = demo()
  const sorted = mainClips(p).slice(1).reverse()
  const next = replaceMain(p.clips, sorted)
  assert.equal(next[0].start, 0)
  assert.ok(next.slice(1, 4).every((c, i) => Math.abs(c.start - next[i].start - next[i].duration) < 0.00001))
  assert.deepEqual(next.slice(4), p.clips.slice(5))
})
test('layers with overlapping intervals use unlocked independent tracks', () => {
  const p = demo()
  assert.equal(freeTrack(p, 'text', 2, 1), 'text3')
  p.tracks.text3 = { locked: true, hidden: false }
  assert.equal(freeTrack(p, 'text', 2, 1), 'text4')
  assert.equal(freeTrack(p, 'text', 7, 1), 'text1')
})
test('keyframes hold, interpolate, and clamp at the segment edges', () => {
  const c = clip({
    keys: {
      scale: [
        { time: 1, value: 75 },
        { time: 3, value: 125 },
      ],
    },
  })
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((t) => valueAt(c, 'scale', t)),
    [75, 75, 100, 125, 125],
  )
  assert.equal(valueAt(c, 'opacity', 2), 100)
})
test('landscape and portrait exports have even dimensions', () => {
  assert.deepEqual(sizeOf('16:9'), { width: 1920, height: 1080 })
  assert.deepEqual(sizeOf('9:16', 720), { width: 720, height: 1280 })
  assert.deepEqual(sizeOf('16:9', 480), { width: 854, height: 480 })
  assert.equal(timeString(3661.5), '01:01:01:15')
})

test('a newly imported photo keeps its proportions', async () => {
  const { importRatio } = await import('../src/model.ts')
  assert.equal(importRatio(800, 1000), '4:5')
  assert.equal(importRatio(1728, 1152), '3:2')
  assert.equal(importRatio(800, 517), '800:517')
})
