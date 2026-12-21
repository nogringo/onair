import { getToken } from 'nostr-tools/nip98'
import { mountChat } from './chat'
import { MEDIA_URL, REFRESH_EVERY_MS, RELAYS } from './config'
import { addressOf, liveTemplate, naddrOf, now, publish, unique, writeRelays, type Live } from './nostr'
import { signer } from './signer'
import { $, LAMP_FACE, copyText, formatClock, setRoom } from './ui'
import { WhipError, WhipPublisher } from './whip'

export interface StudioOptions {
  title: string
  stream: MediaStream
  source: 'camera' | 'screen'
}

class StudioError extends Error {}

const WHIP_MESSAGES: Record<WhipError['reason'], string> = {
  refused: "Le serveur vidéo a refusé la diffusion. Vérifie que l'heure de ton appareil est juste, puis réessaie.",
  unreachable: 'Le serveur vidéo ne répond pas. Réessaie dans un instant.',
  'no-h264': 'Ce navigateur ne sait pas encoder la vidéo en H.264. Essaie avec une version récente de Chrome, Firefox ou Safari.',
  'no-connection': "La connexion vidéo n'a pas pu s'établir. Un pare-feu bloque peut-être le flux : essaie depuis un autre réseau.",
}

export function mountStudio(root: HTMLElement, options: StudioOptions, exit: (notice?: string) => void): () => void {
  setRoom('studio')
  root.innerHTML = `
    <section class="studio">
      <header class="bar">
        <div class="lamp lamp--small is-on" aria-hidden="true">${LAMP_FACE}</div>
        <label class="visually-hidden" for="live-title">Titre du live</label>
        <input id="live-title" class="bar-title" maxlength="120" autocomplete="off">
        <span class="bar-clock" aria-label="Durée du live">00:00:00</span>
      </header>
      <div class="stage">
        <video class="stage-video" autoplay muted playsinline></video>
        <div class="stage-overlay"><p class="stage-status" role="status"></p></div>
      </div>
      <div class="controls">
        <div class="controls-devices">
          <button type="button" class="button" data-toggle="audio" aria-pressed="false">Couper le micro</button>
          <button type="button" class="button" data-toggle="video" aria-pressed="false">Couper l'image</button>
        </div>
        <div class="share" hidden>
          <label for="share-link">Lien à partager</label>
          <div class="share-row">
            <input id="share-link" readonly>
            <button type="button" class="button" data-copy>Copier</button>
          </div>
          <a class="share-elsewhere" target="_blank" rel="noopener">Voir sur zap.stream</a>
        </div>
        <button type="button" class="button button--end" data-end disabled>Terminer le live</button>
      </div>
      <aside class="chat" aria-label="Discussion"></aside>
    </section>`

  const video = $<HTMLVideoElement>(root, '.stage-video')
  const overlay = $(root, '.stage-overlay')
  const status = $(root, '.stage-status')
  const titleInput = $<HTMLInputElement>(root, '#live-title')
  const clock = $(root, '.bar-clock')
  const lamp = $(root, '.lamp')
  const share = $(root, '.share')
  const shareInput = $<HTMLInputElement>(root, '#share-link')
  const endButton = $<HTMLButtonElement>(root, '[data-end]')
  const controls = $(root, '.controls')
  const chat = $(root, '.chat')

  const { stream } = options
  video.srcObject = stream
  video.classList.toggle('is-mirrored', options.source === 'camera')
  titleInput.value = options.title

  const me = signer()
  const d = crypto.randomUUID().replaceAll('-', '').slice(0, 16)
  const path = `live/${me.pubkey}/${d}`
  const whip = new WhipPublisher(`${MEDIA_URL}/${path}/whip`)
  const playlist = `${MEDIA_URL}/${path}/index.m3u8`

  let live: Omit<Live, 'createdAt'> | undefined
  let ended = false
  let unmountChat = () => {}
  let clockTimer: number | undefined
  let refreshTimer: number | undefined

  let lastCreatedAt = 0
  // Two versions of an addressable event with the same created_at tie, and the tie may go to the older one.
  const signLive = (state: Omit<Live, 'createdAt'>) => {
    const template = liveTemplate(state)
    template.created_at = lastCreatedAt = Math.max(template.created_at, lastCreatedAt + 1)
    return me.sign(template)
  }

  const announce = async (update: Partial<Live> = {}) => {
    if (!live) return
    live = { ...live, ...update }
    await publish(live.relays, await signLive(live))
  }

  const setStatus = (text: string) => {
    overlay.hidden = false
    status.textContent = text
  }

  const start = async () => {
    try {
      setStatus('Connexion au serveur vidéo...')
      let token: string
      try {
        token = await getToken(`${MEDIA_URL}/${path}/whip`, 'POST', (t) => me.sign(t))
      } catch {
        throw new StudioError("L'extension a refusé de signer. Accepte sa demande pour passer en direct.")
      }
      await whip.publish(stream, token)
      if (ended) return

      setStatus('Préparation du flux...')
      await waitForPlaylist(playlist, 20000)
      if (ended) return

      setStatus('Annonce sur Nostr...')
      const relays = unique(RELAYS, me.viaExtension ? await writeRelays(me.pubkey) : [])
      live = { pubkey: me.pubkey, d, title: currentTitle(), streaming: playlist, starts: now(), status: 'live', relays }
      try {
        await announce()
      } catch {
        live = undefined
        throw new StudioError("Aucun relais Nostr n'a accepté l'annonce du live. Réessaie dans un instant.")
      }
      if (ended) return
      onAir(live)
    } catch (e) {
      if (ended) return
      const message =
        e instanceof WhipError ? WHIP_MESSAGES[e.reason] : e instanceof StudioError ? e.message : "Le live n'a pas pu démarrer."
      teardown()
      exit(message)
    }
  }

  const onAir = (current: NonNullable<typeof live>) => {
    overlay.hidden = true
    endButton.disabled = false
    const naddr = naddrOf(current.pubkey, current.d, current.relays)
    shareInput.value = `${location.origin}${location.pathname}#${naddr}`
    $<HTMLAnchorElement>(share, '.share-elsewhere').href = `https://zap.stream/${naddr}`
    share.hidden = false

    unmountChat = mountChat(chat, {
      address: addressOf(current.pubkey, current.d),
      relays: current.relays,
      host: current.pubkey,
      emptyText: 'Les messages des spectateurs arriveront ici.',
    })

    const startedAt = current.starts!
    const tick = () => (clock.textContent = formatClock(now() - startedAt))
    tick()
    clockTimer = window.setInterval(tick, 1000)
    refreshTimer = window.setInterval(() => announce().catch(() => {}), REFRESH_EVERY_MS)
  }

  const currentTitle = () => titleInput.value.trim() || 'Live sur Nostr'

  const teardown = () => {
    ended = true
    clearInterval(clockTimer)
    clearInterval(refreshTimer)
    whip.stop()
    stream.getTracks().forEach((t) => t.stop())
    window.removeEventListener('beforeunload', confirmLeave)
    window.removeEventListener('pagehide', leave)
  }

  const end = async (reason?: string) => {
    if (ended) return
    const duration = live ? now() - live.starts! : 0
    const wasLive = Boolean(live)
    teardown()
    if (!wasLive) {
      exit(reason)
      return
    }
    lamp.classList.remove('is-on')
    clock.textContent = formatClock(duration)
    controls.hidden = true
    setStatus('Fin du live...')
    await announce({ status: 'ended', ends: now() }).catch(() => {})
    showEnded(duration, reason)
  }

  const showEnded = (duration: number, reason?: string) => {
    overlay.hidden = false
    overlay.classList.add('is-ended')
    status.textContent = `Live terminé après ${formatClock(duration)}.`
    if (reason) {
      const detail = document.createElement('p')
      detail.className = 'stage-detail'
      detail.textContent = reason
      overlay.append(detail)
    }
    const again = document.createElement('button')
    again.type = 'button'
    again.className = 'button button--end'
    again.textContent = 'Repasser en direct'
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

  // Best effort: a local key signs synchronously, so the ended event usually leaves before the tab closes.
  const leave = () => {
    if (!live || ended) return
    const last = live
    whip.stop(true)
    teardown()
    signLive({ ...last, status: 'ended', ends: now() }).then((event) => publish(last.relays, event))
  }

  window.addEventListener('beforeunload', confirmLeave)
  window.addEventListener('pagehide', leave)

  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-toggle]')) {
    const kind = button.dataset.toggle as 'audio' | 'video'
    const tracks = kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks()
    if (!tracks.length) {
      button.hidden = true
      continue
    }
    button.addEventListener('click', () => {
      const off = button.getAttribute('aria-pressed') !== 'true'
      tracks.forEach((t) => (t.enabled = !off))
      button.setAttribute('aria-pressed', String(off))
      if (kind === 'audio') button.textContent = off ? 'Rétablir le micro' : 'Couper le micro'
      else button.textContent = off ? "Rétablir l'image" : "Couper l'image"
    })
  }

  stream.getVideoTracks()[0]?.addEventListener('ended', () =>
    end(options.source === 'screen' ? "Le partage d'écran s'est arrêté." : "La caméra s'est déconnectée."),
  )
  whip.onConnectionLost(() => end('La connexion au serveur vidéo a été perdue.'))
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

async function waitForPlaylist(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url, { cache: 'no-store' })).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
}
