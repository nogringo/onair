const RETRY_MS = 3000

export function playHls(
  video: HTMLVideoElement,
  url: string,
  { onPlaying, onRetry }: { onPlaying: () => void; onRetry: () => void },
): () => void {
  let stopped = false
  let retry: number | undefined
  let destroy = () => {}

  video.addEventListener('playing', onPlaying)

  const start = async () => {
    const { default: Hls } = await import('hls.js')
    if (stopped) return

    if (Hls.isSupported()) {
      const hls = new Hls({ lowLatencyMode: true })
      destroy = () => hls.destroy()
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || stopped) return
        hls.destroy()
        onRetry()
        retry = window.setTimeout(start, RETRY_MS)
      })
      hls.on(Hls.Events.MANIFEST_PARSED, () => void autoplay(video))
      hls.loadSource(url)
      hls.attachMedia(video)
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      const onError = () => {
        if (stopped) return
        onRetry()
        retry = window.setTimeout(start, RETRY_MS)
      }
      video.addEventListener('error', onError, { once: true })
      video.src = url
      void autoplay(video)
      destroy = () => {
        video.removeEventListener('error', onError)
        video.removeAttribute('src')
        video.load()
      }
    }
  }

  void start()

  return () => {
    stopped = true
    clearTimeout(retry)
    video.removeEventListener('playing', onPlaying)
    destroy()
  }
}

// Browsers refuse unmuted autoplay without a prior interaction: fall back to muted.
async function autoplay(video: HTMLVideoElement) {
  try {
    await video.play()
  } catch {
    video.muted = true
    await video.play().catch(() => {})
  }
}
