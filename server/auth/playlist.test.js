import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { forApple, playlistFetcher } from './playlist.js'

test('names Opus the way Apple expects it, and nothing else', () => {
  const playlist = (codec) =>
    '#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="opus",URI="audio2_stream.m3u8?session=1"\n' +
    `#EXT-X-STREAM-INF:BANDWIDTH=393735,CODECS="avc1.42001f,${codec}",AUDIO="audio"\n` +
    'video1_stream.m3u8?session=1\n'
  assert.equal(forApple(playlist('opus')), playlist('Opus'))
})

test('leaves only full segments in a low-latency playlist', () => {
  const playlist =
    '#EXTM3U\n#EXT-X-VERSION:10\n#EXT-X-TARGETDURATION:2\n' +
    '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=5.20000,CAN-SKIP-UNTIL=12.00000\n' +
    '#EXT-X-PART-INF:PART-TARGET=2.08000\n#EXT-X-MEDIA-SEQUENCE:7\n#EXT-X-MAP:URI="init.mp4"\n' +
    '#EXT-X-PART:DURATION=1.00000,URI="part1.mp4",INDEPENDENT=YES\n#EXTINF:2.00000,\nab_video1_seg9.mp4\n' +
    '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part2.mp4"\n'
  assert.equal(
    forApple(playlist),
    '#EXTM3U\n#EXT-X-VERSION:10\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:7\n#EXT-X-MAP:URI="init.mp4"\n' +
      '#EXTINF:2.00000,\nab_video1_seg9.mp4\n',
  )
})

test('leaves out the gaps and the first segment of a live, and keeps the number of the others', () => {
  const head = (first) => `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${first}\n#EXT-X-MAP:URI="ab_audio2_init.mp4?session=1"\n`
  const gap = '#EXT-X-GAP\n#EXTINF:2.36500,\ngap.mp4\n'
  const segment = (number) =>
    `#EXT-X-PROGRAM-DATE-TIME:2026-12-23T12:19:08.699+01:00\n#EXTINF:1.69900,\nab_audio2_seg${number}.mp4?session=1\n`
  assert.equal(forApple(head(5) + gap + gap + segment(7) + segment(8)), head(8) + segment(8))
  assert.equal(forApple(head(7) + segment(7) + segment(8)), head(8) + segment(8))
  assert.equal(forApple(head(71) + segment(71) + segment(72)), head(71) + segment(71) + segment(72))
})

test('asks MediaMTX as the player would, without following redirects', async (t) => {
  let seen
  const server = createServer((req, res) => {
    seen = req
    res.writeHead(302, { Location: '/elsewhere' }).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const fetchPlaylist = playlistFetcher(`http://127.0.0.1:${server.address().port}`)

  const response = await fetchPlaylist('/live/a/b/index.m3u8?session=1', {
    cookie: 'session=1',
    'x-forwarded-for': '203.0.113.7',
    'x-playback-session-id': 'ABC',
  })
  assert.equal(response.status, 302)
  assert.equal(seen.url, '/live/a/b/index.m3u8?session=1')
  assert.equal(seen.headers.cookie, 'session=1')
  assert.equal(seen.headers['x-forwarded-for'], '203.0.113.7')
  assert.equal(seen.headers['x-playback-session-id'], undefined)
})
