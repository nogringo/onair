import { expect, test } from 'vitest'
import { withOpus } from './whip'

test('adds parameters to the Opus line only', () => {
  const sdp = [
    'm=video 9 UDP/TLS/RTP/SAVPF 102',
    'a=rtpmap:102 H264/90000',
    'a=fmtp:102 packetization-mode=1',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=1',
    '',
  ].join('\r\n')
  expect(withOpus(sdp, 'stereo=1')).toBe(sdp.replace('useinbandfec=1', 'useinbandfec=1;stereo=1'))
})

test('leaves a description without Opus as it is', () => {
  const sdp = 'm=video 9 UDP/TLS/RTP/SAVPF 102\r\na=fmtp:102 packetization-mode=1\r\n'
  expect(withOpus(sdp, 'stereo=1')).toBe(sdp)
})
