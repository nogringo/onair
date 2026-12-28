import { getToken } from 'nostr-tools/nip98'
import type { VerifiedEvent } from 'nostr-tools/pure'
import { mountChat } from './chat'
import { t } from './i18n'
import { COUNT_VIEWERS_EVERY_MS, MEDIA_URL, REFRESH_EVERY_MS, RELAYS } from './config'
import { addressOf, increasingTimestamps, liveTemplate, liveUrl, naddrOf, now, publish, unique, writeRelays, type Live } from './nostr'
import { signer, type Signer } from './signer'
import type { SoundMix } from './sound'
import { $, LAMP_FACE, copyText, formatClock, setRoom } from './ui'
import { WhipError, WhipPublisher } from './whip'

export interface StudioOptions {
  title: string
  stream: MediaStream
  // Screen only: the microphone and the window's sound, behind the stream's audio track.
  mix?: SoundMix
  source: 'camera' | 'screen'
}

// A large screen at the capped bitrate would keep its size and lose its frame rate.
const SCREEN = { width: 1920, height: 1080 }

// The updates of a live wait for its thumbnail, so an ignored request must not hold them back.
const THUMBNAIL_APPROVAL_MS = 30_000

class StudioError extends Error {}

export function mountStudio(root: HTMLElement, options: StudioOptions, exit: (notice?: string) => void): () => void {
  setRoom('studio')
  root.innerHTML = `
    <section class="studio">
      <header class="bar">
        <div class="lamp lamp--small is-on" aria-hidden="true">${LAMP_FACE}</div>
        <label class="visually-hidden" for="live-title">${t.liveTitleLabel}</label>
        <input id="live-title" class="bar-title" maxlength="120" autocomplete="off">
        <span class="bar-viewers" hidden></span>
        <span class="bar-clock" aria-label="${t.liveDuration}">00:00:00</span>
      </header>
      <div class="stage">
        <video class="stage-video" autoplay muted playsinline></video>
        <div class="stage-overlay">
          <p class="stage-status" role="status"></p>
          <button type="button" class="button" data-pick hidden>${t.pickWindow}</button>
        </div>
      </div>
      <div class="controls">
        <div class="controls-devices">
          <button type="button" class="button" data-toggle="audio" aria-pressed="false">${t.muteMic}</button>
          <button type="button" class="button" data-toggle="video" aria-pressed="false">${t.hideVideo}</button>
          <button type="button" class="button" data-switch hidden>${t.switchWindow}</button>
        </div>
        <div class="share" hidden>
          <label for="share-link">${t.shareLink}</label>
          <div class="share-row">
            <input id="share-link" readonly>
            <button type="button" class="button" data-copy>${t.copy}</button>
          </div>
          <a class="share-elsewhere" target="_blank" rel="noopener">${t.seeOnZapStream}</a>
        </div>
        <button type="button" class="button button--end" data-end>${t.cancel}</button>
      </div>
      <aside class="chat" aria-label="${t.chat}"></aside>
    </section>`

  const video = $<HTMLVideoElement>(root, '.stage-video')
  const overlay = $(root, '.stage-overlay')
  const status = $(root, '.stage-status')
  const titleInput = $<HTMLInputElement>(root, '#live-title')
  const clock = $(root, '.bar-clock')
  const viewersLabel = $(root, '.bar-viewers')
  const lamp = $(root, '.lamp')
  const share = $(root, '.share')
  const shareInput = $<HTMLInputElement>(root, '#share-link')
  const endButton = $<HTMLButtonElement>(root, '[data-end]')
  const controls = $(root, '.controls')
  const chat = $(root, '.chat')
  const pickButton = $<HTMLButtonElement>(root, '[data-pick]')
  const switchButton = $<HTMLButtonElement>(root, '[data-switch]')

  const { stream, mix } = options
  video.srcObject = stream
  video.classList.toggle('is-mirrored', options.source === 'camera')
  titleInput.value = options.title

  const me = signer()
  const d = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
  const path = `live/${me.pubkey}/${d}`
  const whip = new WhipPublisher(`${MEDIA_URL}/${path}/whip`, options.source === 'screen' ? SCREEN : undefined)
  const playlist = `${MEDIA_URL}/${path}/index.m3u8`
  const thumbnailUrl = `${MEDIA_URL}/thumbs/${path}.jpg`
  const endedUrl = `${MEDIA_URL}/ended/${path}`
  const viewersUrl = `${MEDIA_URL}/viewers/${path}`

  let live: Omit<Live, 'createdAt'> | undefined
  let announced = false
  let ended = false
  let unmountChat = () => {}
  let clockTimer: number | undefined
  let refreshTimer: number | undefined
  let viewersTimer: number | undefined
  let videoOn = true

  const signsHere = me.kind === 'anonymous' || me.kind === 'key'
  let parting: VerifiedEvent | undefined

  const nextCreatedAt = increasingTimestamps()
  const signLive = (state: Omit<Live, 'createdAt'>, sign = me.sign) => {
    const template = liveTemplate(state)
    template.created_at = nextCreatedAt(template.created_at)
    return sign(template)
  }

  // Signed ahead: a closing tab cannot wait for a remote signer, and the server publishes it if the page dies.
  const prepareEnd = (current: Omit<Live, 'createdAt'>) =>
    signLive({ ...current, status: 'ended', ends: now() })
      .then((signed) => {
        if (ended || (parting && signed.created_at <= parting.created_at)) return
        parting = signed
        return fetch(endedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(signed),
        })
      })
      .catch(() => {})

  const announce = async (update: Partial<Live> = {}, sign = me.sign) => {
    if (!live) return
    const current = (live = { ...live, ...update })
    const event = await signLive(current, sign)
    if (current.status === 'live') {
      // Approved after the end: other apps would show the live as on again.
      if (ended) return
      announced = true
      void prepareEnd(current)
    }
    await publish(current.relays, event)
  }

  // The URL changes with each upload, so that clients fetch the new frame.
  const sendThumbnail = async (sign = me.sign): Promise<string | undefined> => {
    if (!stream.getVideoTracks()[0]?.enabled) return undefined
    try {
      const image = await snapshot(video)
      const signal = AbortSignal.timeout(THUMBNAIL_APPROVAL_MS)
      const authorization = await getToken(thumbnailUrl, 'PUT', (template) => sign(template, { signal }), true)
      const response = await fetch(thumbnailUrl, {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'image/jpeg' },
        body: image,
      })
      return response.ok ? `${thumbnailUrl}?v=${now()}` : undefined
    } catch {
      return undefined
    }
  }

  const countViewers = async () => {
    let viewers: unknown
    try {
      const response = await fetch(viewersUrl, { cache: 'no-store' })
      if (!response.ok) return
      viewers = (await response.json()).viewers
    } catch {
      return
    }
    if (ended || !live || typeof viewers !== 'number') return
    viewersLabel.textContent = t.viewerCount(viewers)
    viewersLabel.hidden = false
    // The event changes only with the number, so that a quiet live costs no extra signature.
    if (viewers !== live.participants) announce({ participants: viewers }).catch(() => {})
  }

  let step = ''
  let approvals = 0
  const showStatus = () => {
    overlay.hidden = false
    status.textContent = approvals ? t.approveInSigner : step
  }
  const setStatus = (text: string) => {
    step = text
    showStatus()
  }

  // For what going live waits for: the status tells when it is up to the person.
  const signToStart: Signer['sign'] = async (template, options) => {
    let waiting = false
    const onwaiting = () => {
      waiting = true
      approvals++
      showStatus()
    }
    try {
      return await me.sign(template, { ...options, onwaiting })
    } catch {
      throw new StudioError(t.signRefused)
    } finally {
      if (waiting) {
        approvals--
        showStatus()
      }
    }
  }

  const start = async () => {
    try {
      setStatus(t.connectingServer)
      const token = await getToken(`${MEDIA_URL}/${path}/whip`, 'POST', signToStart)
      if (ended) return
      await whip.publish(stream, token)
      if (ended) return
      const thumbnail = sendThumbnail(signToStart)

      setStatus(t.preparingStream)
      await waitForPlaylist(playlist, 20000, () => ended)
      if (ended) return

      setStatus(t.announcing)
      const relays = unique(RELAYS, me.kind === 'anonymous' ? [] : await writeRelays(me.pubkey))
      const image = await thumbnail
      if (ended) return
      live = { pubkey: me.pubkey, d, title: currentTitle(), streaming: playlist, image, starts: now(), status: 'live', relays }
      try {
        await announce({}, signToStart)
      } catch (e) {
        live = undefined
        throw e instanceof StudioError ? e : new StudioError(t.noRelayAccepted)
      }
      if (ended) return
      onAir(live)
    } catch (e) {
      if (ended) return
      const message =
        e instanceof WhipError ? t.whip[e.reason] : e instanceof StudioError ? e.message : t.liveFailed
      teardown()
      exit(message)
    }
  }

  const onAir = (current: NonNullable<typeof live>) => {
    overlay.hidden = true
    endButton.textContent = t.endLive
    const naddr = naddrOf(current.pubkey, current.d, current.relays)
    shareInput.value = liveUrl(naddr)
    $<HTMLAnchorElement>(share, '.share-elsewhere').href = `https://zap.stream/${naddr}`
    share.hidden = false

    unmountChat = mountChat(chat, {
      address: addressOf(current.pubkey, current.d),
      relays: current.relays,
      host: current.pubkey,
      emptyText: t.viewersWillWrite,
    })

    const startedAt = current.starts!
    const tick = () => (clock.textContent = formatClock(now() - startedAt))
    tick()
    clockTimer = window.setInterval(tick, 1000)
    refreshTimer = window.setInterval(async () => {
      const image = await sendThumbnail()
      if (!ended) announce(image ? { image } : {}).catch(() => {})
    }, REFRESH_EVERY_MS)
    // Not at once: the page's own check of the playlist holds an HLS session for 30 seconds.
    viewersTimer = window.setInterval(countViewers, COUNT_VIEWERS_EVERY_MS)
  }

  const currentTitle = () => titleInput.value.trim() || t.defaultTitle

  const teardown = () => {
    ended = true
    clearInterval(clockTimer)
    clearInterval(refreshTimer)
    clearInterval(viewersTimer)
    whip.stop()
    stopTracks(stream)
    mix?.close()
    window.removeEventListener('beforeunload', confirmLeave)
    window.removeEventListener('pagehide', leave)
  }

  const end = async (reason?: string) => {
    if (ended) return
    const duration = live ? now() - live.starts! : 0
    teardown()
    if (!announced) {
      exit(reason)
      return
    }
    pickButton.hidden = true
    lamp.classList.remove('is-on')
    viewersLabel.hidden = true
    clock.textContent = formatClock(duration)
    controls.hidden = true
    setStatus(t.ending)
    const approve = detail(t.approveEnding)
    approve.hidden = true
    // A remote signer may take its time: the page moves on, and the event leaves once approved.
    await new Promise<void>((resolve) => {
      const onwaiting = () => {
        approve.hidden = false
        resolve()
      }
      announce({ status: 'ended', ends: now() }, (template) => me.sign(template, { onwaiting }))
        .catch(() => {})
        .finally(() => {
          approve.hidden = true
          resolve()
        })
    })
    showEnded(duration, ...(reason ? [detail(reason)] : []), approve)
  }

  const showEnded = (duration: number, ...details: HTMLElement[]) => {
    overlay.hidden = false
    overlay.classList.add('is-ended')
    status.textContent = t.endedAfter(formatClock(duration))
    overlay.append(...details)
    const again = document.createElement('button')
    again.type = 'button'
    again.className = 'button button--end'
    again.textContent = t.goLiveAgain
    again.addEventListener('click', () => {
      unmountChat()
      exit()
    })
    overlay.append(again)
    again.focus()
  }

  const confirmLeave = (e: BeforeUnloadEvent) => {
    if (!live || ended) return
    e.preventDefault()
    e.returnValue = ''
  }

  // Best effort: the ended event usually leaves before the tab closes.
  const leave = () => {
    if (!live || ended) return
    const last = live
    whip.stop(true)
    teardown()
    if (signsHere) {
      signLive({ ...last, status: 'ended', ends: now() })
        .then((event) => publish(last.relays, event))
        .catch(() => {})
    } else if (parting) {
      publish(last.relays, parting).catch(() => {})
    }
  }

  window.addEventListener('beforeunload', confirmLeave)
  window.addEventListener('pagehide', leave)

  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-toggle]')) {
    const kind = button.dataset.toggle as 'audio' | 'video'
    const tracks = () => {
      if (kind === 'video') return stream.getVideoTracks()
      if (mix) return mix.mic ? [mix.mic] : []
      return stream.getAudioTracks()
    }
    if (!tracks().length) {
      button.hidden = true
      continue
    }
    button.addEventListener('click', () => {
      const off = button.getAttribute('aria-pressed') !== 'true'
      if (kind === 'video') videoOn = !off
      tracks().forEach((t) => (t.enabled = !off))
      button.setAttribute('aria-pressed', String(off))
      if (kind === 'audio') button.textContent = off ? t.unmuteMic : t.muteMic
      else button.textContent = off ? t.showVideo : t.hideVideo
    })
  }

  const useScreen = async (screen: MediaStream) => {
    const [next] = screen.getVideoTracks()
    next.enabled = videoOn
    await whip.replaceVideo(next)
    if (ended) return stopTracks(screen)
    for (const previous of stream.getVideoTracks()) {
      stream.removeTrack(previous)
      previous.stop()
    }
    stream.addTrack(next)
    mix?.share(screen.getAudioTracks()[0])
    video.srcObject = stream
  }

  // The live stays on air, so that one game can close and the next one take over.
  const shareStopped = () => {
    if (ended) return
    if (!announced) return void end(t.screenShareStopped)
    void useScreen(standbyScreen(video.videoWidth, video.videoHeight))
    setStatus(t.shareStoppedLive)
    pickButton.hidden = false
  }

  const pickWindow = async () => {
    let screen: MediaStream
    try {
      screen = await captureWindow()
    } catch {
      return
    }
    if (ended) return stopTracks(screen)
    screen.getVideoTracks()[0].addEventListener('ended', shareStopped)
    await useScreen(screen)
    if (pickButton.hidden) return
    pickButton.hidden = true
    overlay.hidden = true
  }

  const firstVideo = stream.getVideoTracks()[0]
  if (options.source === 'screen') {
    firstVideo?.addEventListener('ended', shareStopped)
    switchButton.hidden = false
    switchButton.addEventListener('click', pickWindow)
    pickButton.addEventListener('click', pickWindow)
  } else {
    firstVideo?.addEventListener('ended', () => end(t.cameraDisconnected))
  }
  whip.onConnectionLost(() => end(t.connectionLost))
  endButton.addEventListener('click', () => end())
  $<HTMLButtonElement>(root, '[data-copy]').addEventListener('click', (e) =>
    copyText(e.currentTarget as HTMLButtonElement, shareInput.value),
  )
  titleInput.addEventListener('change', () => announce({ title: currentTitle() }).catch(() => {}))
  titleInput.addEventListener('keydown', (e) => e.key === 'Enter' && titleInput.blur())

  void start()

  return () => {
    leave()
    teardown()
    unmountChat()
  }
}

function detail(text: string): HTMLParagraphElement {
  const line = document.createElement('p')
  line.className = 'stage-detail'
  line.textContent = text
  return line
}

async function waitForPlaylist(url: string, timeoutMs: number, stopped: () => boolean) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && !stopped()) {
    try {
      if ((await fetch(url, { cache: 'no-store' })).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
}

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((t) => t.stop())
}

// The sound is up to the browser and to the person: there may be no audio track.
export async function captureWindow(): Promise<MediaStream> {
  const options: DisplayMediaStreamOptions & { systemAudio: string; windowAudio: string } = {
    video: { width: { max: SCREEN.width }, height: { max: SCREEN.height }, frameRate: { ideal: 30 } },
    // Voice processing would eat the music.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: 'include',
    windowAudio: 'window',
  }
  const screen = await navigator.mediaDevices.getDisplayMedia(options)
  screen.getVideoTracks()[0].contentHint = 'detail'
  return screen
}

// Same size as the last frame, so that HLS players need not reinitialize. A hidden tab
// runs timers about once a second, which is enough for a still image.
function standbyScreen(width: number, height: number): MediaStream {
  const canvas = document.createElement('canvas')
  canvas.width = width || 1280
  canvas.height = height || 720
  const context = canvas.getContext('2d')!
  const colors = getComputedStyle(document.documentElement)
  const paint = () => {
    context.fillStyle = colors.getPropertyValue('--studio')
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = colors.getPropertyValue('--studio-ink')
    context.font = `700 ${Math.round(canvas.height / 10)}px 'Big Shoulders Variable', 'Arial Narrow', sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(t.backSoon, canvas.width / 2, canvas.height / 2, canvas.width * 0.9)
  }
  paint()
  const screen = canvas.captureStream(1)
  const [track] = screen.getVideoTracks()
  const timer = setInterval(() => (track.readyState === 'live' ? paint() : clearInterval(timer)), 1000)
  return screen
}

const THUMBNAIL_WIDTH = 640

async function snapshot(video: HTMLVideoElement): Promise<Blob> {
  if (!video.videoWidth) throw new Error('No frame yet')
  const width = Math.min(THUMBNAIL_WIDTH, video.videoWidth)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round((width * video.videoHeight) / video.videoWidth)
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No JPEG'))), 'image/jpeg', 0.8),
  )
}
