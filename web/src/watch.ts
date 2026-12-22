import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { mountChat } from './chat'
import { t } from './i18n'
import { RELAYS } from './config'
import { LIVE_KIND, addressOf, displayName, onProfiles, parseLive, pool, unique, type Live } from './nostr'
import { playHls } from './player'
import { $, LAMP_FACE, setRoom } from './ui'

const NOT_FOUND_AFTER_MS = 8000

// NIP-01: on equal created_at, the lowest id wins.
const isNewer = (a: Event, b: Event) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)

export function mountWatch(root: HTMLElement, naddr: string): () => void {
  setRoom('studio')
  let pointer: nip19.AddressPointer
  try {
    const decoded = nip19.decode(naddr)
    if (decoded.type !== 'naddr' || decoded.data.kind !== LIVE_KIND) throw new Error()
    pointer = decoded.data
  } catch {
    root.innerHTML = `
      <section class="missing">
        <p>${t.notALive}</p>
        <a class="button" href="#">${t.goLiveToo}</a>
      </section>`
    return () => {}
  }

  root.innerHTML = `
    <section class="studio watch">
      <header class="bar">
        <div class="lamp lamp--small" aria-hidden="true">${LAMP_FACE}</div>
        <h1 class="bar-title"></h1>
        <span class="bar-host"></span>
      </header>
      <div class="stage">
        <video class="stage-video" controls playsinline></video>
        <div class="stage-overlay"><p class="stage-status" role="status">${t.searchingLive}</p></div>
        <button type="button" class="button unmute" hidden>${t.unmute}</button>
      </div>
      <div class="controls">
        <a class="button" href="#">${t.goLiveToo}</a>
        <a class="share-elsewhere" target="_blank" rel="noopener">${t.seeOnZapStream}</a>
      </div>
      <aside class="chat" aria-label="${t.chat}"></aside>
    </section>`

  const title = $(root, '.bar-title')
  const host = $(root, '.bar-host')
  const lamp = $(root, '.lamp')
  const video = $<HTMLVideoElement>(root, '.stage-video')
  const overlay = $(root, '.stage-overlay')
  const status = $(root, '.stage-status')
  const unmute = $<HTMLButtonElement>(root, '.unmute')
  const chat = $(root, '.chat')
  $<HTMLAnchorElement>(root, '.share-elsewhere').href = `https://zap.stream/${naddr}`

  const relays = unique(pointer.relays ?? [], RELAYS)
  const address = addressOf(pointer.pubkey, pointer.identifier)
  let latest: Event | undefined
  let playing: { url: string; stop: () => void } | undefined
  let unmountChat: (() => void) | undefined

  const setStatus = (text?: string) => {
    overlay.hidden = !text
    status.textContent = text ?? ''
  }

  const showHost = () => (host.textContent = t.byHost(displayName(pointer.pubkey)))
  showHost()
  const stopProfiles = onProfiles(showHost)

  const startChat = (live?: Live) => {
    unmountChat ??= mountChat(chat, {
      address,
      relays: unique(live?.relays.slice(0, 4) ?? [], relays),
      host: pointer.pubkey,
      emptyText: t.nobodyWrote,
      identity: true,
    })
  }

  const stopPlayer = () => {
    playing?.stop()
    playing = undefined
  }

  const apply = (live: Live) => {
    title.textContent = live.title
    document.title = `${live.title} - On Air`
    lamp.classList.toggle('is-on', live.status === 'live')
    startChat(live)

    if (live.status === 'live' && live.streaming) {
      if (playing?.url === live.streaming) return
      stopPlayer()
      setStatus(t.connectingStream)
      const onRetry = () => setStatus(t.streamRetry)
      playing = { url: live.streaming, stop: playHls(video, live.streaming, { onPlaying, onRetry }) }
    } else if (live.status === 'live') {
      stopPlayer()
      setStatus(t.noStreamUrl)
    } else {
      stopPlayer()
      setStatus(live.status === 'planned' ? t.notStarted : t.ended)
    }
  }

  const onPlaying = () => {
    setStatus()
    unmute.hidden = !video.muted
  }

  unmute.addEventListener('click', () => {
    video.muted = false
    unmute.hidden = true
  })

  const subscription = pool.subscribe(
    relays,
    { kinds: [LIVE_KIND], authors: [pointer.pubkey], '#d': [pointer.identifier] },
    {
      onevent: (event) => {
        if (latest && !isNewer(event, latest)) return
        latest = event
        apply(parseLive(event))
      },
    },
  )

  const notFound = window.setTimeout(() => {
    if (latest) return
    title.textContent = t.liveNotFound
    setStatus(t.liveNotFoundDetail)
    startChat()
  }, NOT_FOUND_AFTER_MS)

  return () => {
    clearTimeout(notFound)
    subscription.close()
    stopPlayer()
    stopProfiles()
    unmountChat?.()
  }
}
