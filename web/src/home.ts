import { ALLOWLIST_PAGE, MEDIA_URL, SOURCE_CODE_PAGE } from './config'
import { t } from './i18n'
import { onProfiles } from './nostr'
import { chooseIdentity, showIdentity } from './login'
import { signer } from './signer'
import { SoundMix } from './sound'
import { captureWindow, mountStudio, type StudioOptions } from './studio'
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
        <p class="home-source"><a href="${SOURCE_CODE_PAGE}" target="_blank" rel="noopener">${t.sourceCode}</a></p>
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
    // The anonymous key is never on the list: the lamp asks for a key that may be.
    const needsLogin = (allowed: boolean | undefined) => signer().kind === 'anonymous' && allowed !== true
    const showAccess = async () => {
      const check = access
      const allowed = await check
      if (check !== access || capturing) return
      const login = needsLogin(allowed)
      lamp.disabled = allowed === false && !login
      lamp.setAttribute('aria-label', login ? t.lampLogInLabel : t.lampLabel)
      if (login) hint.replaceChildren(...withListLink(t.anonymousNotListed))
      else hint.replaceChildren(...(allowed === false ? withListLink(t.keyNotListed) : [t.homeHint]))
    }
    void showAccess()

    const changeSigner = () => {
      showNotice()
      access = mayStream(signer().pubkey)
      void showAccess()
      renderIdentity()
    }
    const renderIdentity = () =>
      showIdentity(identity, { anonymous: t.anonymousIdentity, named: t.identityOf }, changeSigner)
    renderIdentity()
    const stopProfiles = onProfiles(renderIdentity)

    lamp.addEventListener('click', async () => {
      lamp.disabled = capturing = true
      const allowed = await access
      if (needsLogin(allowed) || allowed === false) {
        capturing = false
        void showAccess()
        if (needsLogin(allowed)) chooseIdentity(changeSigner)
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
      unmountView = mountStudio(target, { title: title || t.defaultTitle, source, ...result }, (message) => {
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

// `text` holds {list}, which becomes a link to the allowlist.
function withListLink(text: string): (string | Node)[] {
  const link = document.createElement('a')
  link.href = ALLOWLIST_PAGE
  link.target = '_blank'
  link.rel = 'noopener'
  link.textContent = 'nostr-allowlist'
  const [before, after] = text.split('{list}')
  return [before, link, after]
}

type Capture = Pick<StudioOptions, 'stream' | 'mix'>

// Returns the capture, an error to show, or nothing when the person cancelled.
async function capture(source: StudioOptions['source']): Promise<Capture | string | undefined> {
  if (!navigator.mediaDevices) return t.needsHttps
  try {
    if (source === 'camera') {
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
      const stream = await navigator.mediaDevices
        .getUserMedia({ video, audio: { echoCancellation: true, noiseSuppression: true } })
        .catch((e) => {
          if ((e as DOMException).name !== 'NotFoundError') throw e
          return navigator.mediaDevices.getUserMedia({ video })
        })
      return { stream }
    }
    const screen = await captureWindow()
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined)
    const mix = new SoundMix(mic?.getAudioTracks()[0])
    mix.share(screen.getAudioTracks()[0])
    return { stream: new MediaStream([...screen.getVideoTracks(), mix.track]), mix }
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
