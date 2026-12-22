import { ALLOWLIST_PAGE, MEDIA_URL } from './config'
import { t } from './i18n'
import { displayName, onProfiles } from './nostr'
import { extensionAvailable, signer, useExtensionSigner, useLocalSigner } from './signer'
import { mountStudio, type StudioOptions } from './studio'
import { $, LAMP_FACE, setRoom } from './ui'

const LAST_TITLE = 'onair:title'

export function mountHome(root: HTMLElement): () => void {
  let unmountView = renderHome(root)

  function renderHome(target: HTMLElement, notice?: string): () => void {
    setRoom('wall')
    document.title = 'On Air'
    target.innerHTML = `
      <section class="home">
        <button type="button" class="lamp" aria-label="${t.lampLabel}" aria-describedby="home-hint">${LAMP_FACE}</button>
        <p class="home-hint" id="home-hint">${t.homeHint}</p>
        <p class="home-notice" role="alert" hidden></p>
        <form class="home-options">
          <label class="field">
            <span>${t.titleLabel}</span>
            <input name="title" maxlength="120" autocomplete="off" placeholder="${t.defaultTitle}">
          </label>
          <fieldset class="field source">
            <legend>${t.sourceLegend}</legend>
            <div class="source-options">
              <label><input type="radio" name="source" value="camera" checked> ${t.sourceCamera}</label>
              <label><input type="radio" name="source" value="screen"> ${t.sourceScreen}</label>
            </div>
          </fieldset>
        </form>
        <p class="identity"></p>
      </section>`

    const lamp = $<HTMLButtonElement>(target, '.lamp')
    const hint = $(target, '.home-hint')
    const noticeEl = $(target, '.home-notice')
    const form = $<HTMLFormElement>(target, '.home-options')
    const titleInput = $<HTMLInputElement>(form, 'input[name=title]')
    const identity = $(target, '.identity')
    titleInput.value = localStorage.getItem(LAST_TITLE) ?? ''

    const showNotice = (text?: string) => {
      noticeEl.textContent = text ?? ''
      noticeEl.hidden = !text
    }
    showNotice(notice)

    let access = mayStream(signer().pubkey)
    let capturing = false
    const showAccess = async () => {
      const check = access
      const allowed = await check
      if (check !== access || capturing) return
      lamp.disabled = allowed === false
      hint.replaceChildren(...(allowed === false ? notListed() : [t.homeHint]))
    }
    void showAccess()

    let identityRender = 0
    const changeSigner = () => {
      access = mayStream(signer().pubkey)
      void showAccess()
      void renderIdentity()
    }
    const renderIdentity = async () => {
      const render = ++identityRender
      const me = signer()
      const text = document.createElement('span')
      const action = document.createElement('button')
      action.type = 'button'
      action.className = 'link'
      if (me.viaExtension) {
        text.textContent = t.identityOf(displayName(me.pubkey))
        action.textContent = t.useAnonymous
        action.addEventListener('click', () => {
          useLocalSigner()
          changeSigner()
        })
      } else {
        text.textContent = t.anonymousIdentity
        action.textContent = t.useExtension
        action.addEventListener('click', async () => {
          try {
            await useExtensionSigner()
            showNotice()
          } catch {
            showNotice(t.extensionNoKey)
          }
          changeSigner()
        })
      }
      identity.replaceChildren(text)
      if ((me.viaExtension || (await extensionAvailable())) && render === identityRender) identity.append(action)
    }
    void renderIdentity()
    const stopProfiles = onProfiles(() => void renderIdentity())

    lamp.addEventListener('click', async () => {
      lamp.disabled = capturing = true
      if ((await access) === false) {
        capturing = false
        void showAccess()
        return
      }
      const source = new FormData(form).get('source') as StudioOptions['source']
      const title = titleInput.value.trim()
      localStorage.setItem(LAST_TITLE, title)
      showNotice()
      lamp.classList.add('is-on')
      hint.textContent = source === 'camera' ? t.allowCamera : t.pickScreen

      const result = await capture(source)
      if (typeof result === 'string' || !result) {
        capturing = false
        lamp.classList.remove('is-on')
        showNotice(result || undefined)
        void showAccess()
        return
      }

      stopProfiles()
      unmountView = mountStudio(target, { title: title || t.defaultTitle, stream: result, source }, (message) => {
        unmountView = renderHome(target, message)
      })
    })

    return stopProfiles
  }

  return () => unmountView()
}

// Undefined when the server cannot tell: it checks the key again when the live starts.
async function mayStream(pubkey: string): Promise<boolean | undefined> {
  try {
    const response = await fetch(`${MEDIA_URL}/allowed/${pubkey}`, { cache: 'no-store' })
    return response.ok ? Boolean((await response.json()).allowed) : undefined
  } catch {
    return undefined
  }
}

function notListed(): (string | Node)[] {
  const link = document.createElement('a')
  link.href = ALLOWLIST_PAGE
  link.target = '_blank'
  link.rel = 'noopener'
  link.textContent = 'nostr-allowlist'
  const [before, after] = (signer().viaExtension ? t.keyNotListed : t.anonymousNotListed).split('{list}')
  return [before, link, after]
}

// Returns the stream, an error to show, or nothing when the person cancelled.
async function capture(source: StudioOptions['source']): Promise<MediaStream | string | undefined> {
  if (!navigator.mediaDevices) return t.needsHttps
  try {
    if (source === 'camera') {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
      return await navigator.mediaDevices
        .getUserMedia({ video, audio: { echoCancellation: true, noiseSuppression: true } })
        .catch((e) => {
          if ((e as DOMException).name !== 'NotFoundError') throw e
          return navigator.mediaDevices.getUserMedia({ video })
        })
    }
    const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false })
    screen.getVideoTracks()[0].contentHint = 'detail'
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined)
    mic?.getAudioTracks().forEach((t) => screen.addTrack(t))
    return screen
  } catch (e) {
    const name = (e as DOMException).name
    if (source === 'screen' && name === 'NotAllowedError') return undefined
    if (name === 'NotAllowedError')
      return t.cameraBlocked
    if (name === 'NotFoundError' || name === 'OverconstrainedError')
      return t.noCamera
    if (name === 'NotReadableError') return t.cameraBusy
    return t.captureFailed
  }
}
