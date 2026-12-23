export interface Size {
  width: number
  height: number
}

// Chromium only, and absent from TypeScript's DOM types.
interface Insertable {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
  MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> }
}

const REPEAT_EVERY_MS = 500

// MediaMTX describes the picture to players once, when the live starts: if its size changes later, Apple's
// players and hls.js in Safari lose the picture for good, and Chrome stretches it. This track keeps one size.
export class SteadyVideo {
  readonly track: MediaStreamTrack
  private readonly writer: WritableStreamDefaultWriter<VideoFrame>
  private readonly timer: number
  private canvas?: OffscreenCanvas
  private source!: MediaStreamTrack
  private hidden = false
  private reader?: ReadableStreamDefaultReader<VideoFrame>

  static of(source: MediaStreamTrack, size?: Size): SteadyVideo | undefined {
    const { MediaStreamTrackProcessor, MediaStreamTrackGenerator } = globalThis as Insertable
    if (!MediaStreamTrackProcessor || !MediaStreamTrackGenerator) return undefined
    return new SteadyVideo(source, size)
  }

  // Without a size, the first frame gives it.
  private constructor(source: MediaStreamTrack, size?: Size) {
    const generator = new (globalThis as Insertable).MediaStreamTrackGenerator!({ kind: 'video' })
    generator.contentHint = source.contentHint
    this.track = generator
    this.writer = generator.writable.getWriter()
    if (size) this.canvas = new OffscreenCanvas(size.width, size.height)
    // A window that does not change gives no frame, and HLS needs some to go on. In a hidden tab, this runs once a second.
    this.timer = window.setInterval(() => this.send(), REPEAT_EVERY_MS)
    this.use(source)
  }

  use(source: MediaStreamTrack) {
    void this.reader?.cancel().catch(() => {})
    this.source = source
    this.reader = new (globalThis as Insertable).MediaStreamTrackProcessor!({ track: source }).readable.getReader()
    void this.read(this.reader)
  }

  stop() {
    clearInterval(this.timer)
    void this.reader?.cancel().catch(() => {})
    this.reader = undefined
    this.track.stop()
  }

  private async read(reader: ReadableStreamDefaultReader<VideoFrame>) {
    for (;;) {
      const { value: frame } = await reader.read()
      if (!frame) return
      if (reader === this.reader) this.draw(frame)
      frame.close()
    }
  }

  private draw(frame: VideoFrame) {
    const size = { width: frame.displayWidth, height: frame.displayHeight }
    // H.264 only has even sizes.
    this.canvas ??= new OffscreenCanvas(size.width & ~1, size.height & ~1)
    const { x, y, width, height } = fit(size, this.canvas)
    const context = this.canvas.getContext('2d')!
    context.fillRect(0, 0, this.canvas.width, this.canvas.height)
    context.drawImage(frame, x, y, width, height)
    this.send()
  }

  private send() {
    if (!this.canvas) return
    const hidden = !this.source.enabled
    // Never repeat the last picture of a video that was just hidden.
    if (hidden) this.canvas.getContext('2d')!.fillRect(0, 0, this.canvas.width, this.canvas.height)
    // Shown again, a window that does not change gives a frame only to a new reader.
    else if (this.hidden) this.use(this.source)
    this.hidden = hidden
    const frame = new VideoFrame(this.canvas, { timestamp: Math.round(performance.now() * 1000) })
    this.writer.write(frame).catch(() => frame.close())
  }
}

// The largest place for the picture inside the frame, in the middle, with its proportions.
export function fit(picture: Size, frame: Size): Size & { x: number; y: number } {
  const scale = Math.min(frame.width / picture.width, frame.height / picture.height)
  const width = Math.round(picture.width * scale)
  const height = Math.round(picture.height * scale)
  return { x: Math.floor((frame.width - width) / 2), y: Math.floor((frame.height - height) / 2), width, height }
}
