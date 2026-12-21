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
        <button type="button" class="lamp" aria-label="ON AIR : passer en direct" aria-describedby="home-hint">${LAMP_FACE}</button>
        <p class="home-hint" id="home-hint">Appuie sur la lampe pour passer en direct sur Nostr.</p>
        <p class="home-notice" role="alert" hidden></p>
        <form class="home-options">
          <label class="field">
            <span>Titre</span>
            <input name="title" maxlength="120" autocomplete="off" placeholder="Live sur Nostr">
          </label>
          <fieldset class="field source">
            <legend>Diffuser</legend>
            <div class="source-options">
              <label><input type="radio" name="source" value="camera" checked> ma caméra</label>
              <label><input type="radio" name="source" value="screen"> mon écran</label>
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

    let identityRender = 0
    const renderIdentity = async () => {
      const render = ++identityRender
      const me = signer()
      const text = document.createElement('span')
      const action = document.createElement('button')
      action.type = 'button'
      action.className = 'link'
      if (me.viaExtension) {
        text.textContent = `Tu diffuses en tant que ${displayName(me.pubkey)}. `
        action.textContent = "Utiliser l'identité anonyme"
        action.addEventListener('click', () => {
          useLocalSigner()
          void renderIdentity()
        })
      } else {
        text.textContent = 'Tu diffuses sous une identité anonyme, gardée dans ce navigateur. '
        action.textContent = 'Utiliser mon extension Nostr'
        action.addEventListener('click', async () => {
          try {
            await useExtensionSigner()
            showNotice()
          } catch {
            showNotice("L'extension n'a pas donné ta clé publique. Accepte sa demande, ou garde l'identité anonyme.")
          }
          void renderIdentity()
        })
      }
      identity.replaceChildren(text)
      if ((me.viaExtension || (await extensionAvailable())) && render === identityRender) identity.append(action)
    }
    void renderIdentity()
    const stopProfiles = onProfiles(() => void renderIdentity())

    lamp.addEventListener('click', async () => {
      const source = new FormData(form).get('source') as StudioOptions['source']
      const title = titleInput.value.trim()
      localStorage.setItem(LAST_TITLE, title)
      showNotice()
      lamp.disabled = true
      lamp.classList.add('is-on')
      hint.textContent = source === 'camera' ? 'Autorise la caméra et le micro.' : "Choisis l'écran ou la fenêtre à diffuser."

      const result = await capture(source)
      if (typeof result === 'string' || !result) {
        lamp.disabled = false
        lamp.classList.remove('is-on')
        hint.textContent = 'Appuie sur la lampe pour passer en direct sur Nostr.'
        showNotice(result || undefined)
        return
      }

      stopProfiles()
      unmountView = mountStudio(target, { title: title || 'Live sur Nostr', stream: result, source }, (message) => {
        unmountView = renderHome(target, message)
      })
    })

    return stopProfiles
  }

  return () => unmountView()
}

// Returns the stream, an error to show, or nothing when the person cancelled.
async function capture(source: StudioOptions['source']): Promise<MediaStream | string | undefined> {
  if (!navigator.mediaDevices) return 'Ce navigateur ne donne pas accès à la caméra sur cette page. Ouvre le site en https.'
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
      return "L'accès à la caméra est bloqué. Autorise-le dans les réglages du navigateur, puis appuie à nouveau sur la lampe."
    if (name === 'NotFoundError' || name === 'OverconstrainedError')
      return 'Aucune caméra trouvée. Branche-en une, ou diffuse ton écran.'
    if (name === 'NotReadableError') return 'La caméra est déjà utilisée par une autre application.'
    return "La capture n'a pas pu démarrer."
  }
}
