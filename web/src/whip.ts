import { SteadyVideo, type Size } from './steady'

export type WhipFailure = 'refused' | 'unreachable' | 'no-h264' | 'no-connection'

export class WhipError extends Error {
  constructor(readonly reason: WhipFailure) {
    super(reason)
  }
}

const VIDEO_BITRATE = 2_500_000
const MUSIC_BITRATE = 128_000

export class WhipPublisher {
  private readonly pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' })
  private resource?: string
  private videoSender?: RTCRtpSender
  private steady?: SteadyVideo

  // `frame` is the size of the video for the whole live. Without it, the first picture gives it.
  constructor(
    private readonly endpoint: string,
    private readonly frame?: Size,
  ) {}

  async publish(stream: MediaStream, token: string): Promise<void> {
    for (const track of stream.getTracks()) {
      if (track.kind === 'video') this.steady = SteadyVideo.of(track, this.frame)
      const sent = track.kind === 'video' ? (this.steady?.track ?? track) : track
      const transceiver = this.pc.addTransceiver(sent, { direction: 'sendonly', streams: [stream] })
      if (track.kind !== 'video') continue
      // MediaMTX copies the video into HLS as is, and HLS has no VP8.
      preferH264(transceiver)
      this.videoSender = transceiver.sender
    }

    await this.pc.setLocalDescription(await this.pc.createOffer())
    await iceGathered(this.pc, 2000)

    const music = stream.getAudioTracks().some((t) => t.contentHint === 'music')
    const offer = this.pc.localDescription!.sdp
    let response: Response
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${token}` },
        // MediaMTX reads the number of channels for HLS in the offer.
        body: music ? withOpus(offer, 'sprop-stereo=1') : offer,
      })
    } catch {
      throw new WhipError('unreachable')
    }
    if (response.status === 401 || response.status === 403) throw new WhipError('refused')
    if (!response.ok) throw new WhipError('unreachable')

    const location = response.headers.get('Location')
    if (location) this.resource = new URL(location, this.endpoint).href
    const answer = await response.text()
    // Browsers encode Opus in mono, at a voice bitrate, unless the answer asks for more.
    const sdp = music ? withOpus(answer, `stereo=1;maxaveragebitrate=${MUSIC_BITRATE}`) : answer
    await this.pc.setRemoteDescription({ type: 'answer', sdp })
    await connected(this.pc, 15000)
    await this.capVideoBitrate()
  }

  onConnectionLost(listener: () => void) {
    this.pc.addEventListener('connectionstatechange', () => {
      if (this.pc.connectionState === 'failed') listener()
    })
  }

  async replaceVideo(track: MediaStreamTrack) {
    if (this.steady) this.steady.use(track)
    else await this.videoSender?.replaceTrack(track)
  }

  stop(keepalive = false) {
    this.pc.close()
    this.steady?.stop()
    if (this.resource) fetch(this.resource, { method: 'DELETE', keepalive }).catch(() => {})
    this.resource = undefined
  }

  private async capVideoBitrate() {
    const sender = this.videoSender
    if (!sender) return
    const parameters = sender.getParameters()
    if (!parameters.encodings?.length) return
    parameters.encodings[0].maxBitrate = VIDEO_BITRATE
    // A resolution change midway forces HLS players to reinitialize: lower the frame rate instead.
    parameters.degradationPreference = 'maintain-resolution'
    await sender.setParameters(parameters).catch(() => {})
  }
}

export function withOpus(sdp: string, parameters: string): string {
  const opus = sdp.match(/^a=rtpmap:(\d+) opus\//im)?.[1]
  return sdp.replace(new RegExp(`^a=fmtp:${opus} .*`, 'm'), `$&;${parameters}`)
}

function preferH264(transceiver: RTCRtpTransceiver) {
  const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? []
  const h264 = codecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264')
  if (!h264.length) throw new WhipError('no-h264')
  const score = (c: RTCRtpCodec) =>
    (c.sdpFmtpLine?.includes('packetization-mode=1') ? 2 : 0) + (c.sdpFmtpLine?.includes('42e01f') ? 1 : 0)
  h264.sort((a, b) => score(b) - score(a))
  const repair = codecs.filter((c) => /\/(rtx|red|ulpfec)$/i.test(c.mimeType))
  transceiver.setCodecPreferences([...h264, ...repair])
}

function iceGathered(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = () => pc.iceGatheringState === 'complete' && done()
    pc.addEventListener('icegatheringstatechange', check)
    setTimeout(done, timeoutMs)
  })
}

function connected(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(), timeoutMs)
    const fail = () => {
      cleanup()
      reject(new WhipError('no-connection'))
    }
    const check = () => {
      if (pc.connectionState === 'connected') {
        cleanup()
        resolve()
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail()
    }
    const cleanup = () => {
      clearTimeout(timer)
      pc.removeEventListener('connectionstatechange', check)
    }
    pc.addEventListener('connectionstatechange', check)
    check()
  })
}
