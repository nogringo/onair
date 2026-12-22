// WHIP negotiates its tracks once: the window's sound comes and goes inside a single published track.
export class SoundMix {
  private readonly context = new AudioContext()
  private readonly output = this.context.createMediaStreamDestination()
  private shared?: { track: MediaStreamTrack; node: AudioNode }

  constructor(readonly mic?: MediaStreamTrack) {
    this.track.contentHint = 'music'
    if (mic) this.connect(mic)
    void this.context.resume()
  }

  get track(): MediaStreamTrack {
    return this.output.stream.getAudioTracks()[0]
  }

  share(track?: MediaStreamTrack) {
    this.shared?.node.disconnect()
    this.shared?.track.stop()
    this.shared = track && { track, node: this.connect(track) }
  }

  close() {
    this.share()
    this.mic?.stop()
    this.context.close().catch(() => {})
  }

  private connect(track: MediaStreamTrack): AudioNode {
    const node = this.context.createMediaStreamSource(new MediaStream([track]))
    node.connect(this.output)
    return node
  }
}
