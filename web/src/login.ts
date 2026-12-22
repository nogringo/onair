import { renderSVG } from 'uqr'
import { t } from './i18n'
import { displayName } from './nostr'
import {
  InvalidInput,
  extensionAvailable,
  nostrConnect,
  signer,
  useBunker,
  useExtensionSigner,
  useLocalSigner,
  usePrivateKey,
} from './signer'
import { $, copyText } from './ui'

interface IdentityOptions {
  anonymous: string
  named: (name: string) => string
  leaveTo: 'login' | 'anonymous'
}

// Fills `target` with who signs here, and a button to log in, change keys or go back to the anonymous identity.
export function showIdentity(target: HTMLElement, options: IdentityOptions, changed: () => void) {
  const me = signer()
  const text = document.createElement('span')
  const action = document.createElement('button')
  action.type = 'button'
  action.className = 'link'
  if (me.kind === 'anonymous') {
    text.textContent = options.anonymous
    action.textContent = t.logIn
    action.addEventListener('click', () => openLogin(changed))
  } else if (options.leaveTo === 'login') {
    text.textContent = options.named(displayName(me.pubkey))
    action.textContent = t.changeIdentity
    action.addEventListener('click', () => openLogin(changed))
  } else {
    text.textContent = options.named(displayName(me.pubkey))
    action.textContent = t.useAnonymous
    action.addEventListener('click', () => {
      useLocalSigner()
      changed()
    })
  }
  target.replaceChildren(text, action)
}

// `changed` runs once another identity is in place, even if the dialog was closed meanwhile.
export function openLogin(changed: () => void) {
  const dialog = document.createElement('dialog')
  dialog.className = 'login'
  dialog.setAttribute('aria-labelledby', 'login-title')
  dialog.innerHTML = `
    <div class="login-head">
      <h2 id="login-title">${t.logIn}</h2>
      <button type="button" class="login-close" aria-label="${t.close}">×</button>
    </div>
    <section class="login-section" data-extension hidden>
      <button type="button" class="button">${t.useExtension}</button>
    </section>
    <section class="login-section" aria-labelledby="login-remote">
      <h3 id="login-remote">${t.remoteSigner}</h3>
      <p class="login-note">${t.remoteSignerHint}</p>
      <div class="login-qr" role="img" aria-label="${t.qrLabel}"></div>
      <div class="login-row">
        <a class="button" data-open>${t.openSignerApp}</a>
        <button type="button" class="button" data-copy>${t.copyLink}</button>
      </div>
      <form class="login-form" data-bunker>
        <label for="bunker-input">${t.bunkerLabel}</label>
        <div class="login-row">
          <input id="bunker-input" autocomplete="off" spellcheck="false" placeholder="bunker://..." required>
          <button type="submit" class="button">${t.connect}</button>
        </div>
      </form>
    </section>
    <section class="login-section" aria-labelledby="login-key">
      <h3 id="login-key">${t.privateKey}</h3>
      <form class="login-form" data-key>
        <label for="nsec-input">${t.nsecLabel}</label>
        <div class="login-row">
          <input id="nsec-input" type="password" autocomplete="off" spellcheck="false" placeholder="nsec1..." required>
          <button type="submit" class="button">${t.connect}</button>
        </div>
        <p class="login-note">${t.privateKeyNote}</p>
      </form>
    </section>
    <p class="login-error" role="alert" hidden></p>`

  const error = $(dialog, '.login-error')
  const showError = (...content: (string | Node)[]) => {
    error.replaceChildren(...content)
    error.hidden = !content.length
  }

  const abort = new AbortController()
  dialog.addEventListener('close', () => {
    abort.abort()
    dialog.remove()
  })
  $(dialog, '.login-close').addEventListener('click', () => dialog.close())

  const done = () => {
    if (dialog.open) dialog.close()
    changed()
  }

  const extension = $(dialog, '[data-extension]')
  void extensionAvailable().then((available) => (extension.hidden = !available))
  $(extension, 'button').addEventListener('click', async () => {
    showError()
    try {
      await useExtensionSigner()
      done()
    } catch {
      showError(t.extensionNoKey)
    }
  })

  const connect = nostrConnect(abort.signal)
  $(dialog, '.login-qr').innerHTML = renderSVG(connect.uri, { whiteColor: '#fff', blackColor: '#231f29', border: 2 })
  $<HTMLAnchorElement>(dialog, '[data-open]').href = connect.uri
  $<HTMLButtonElement>(dialog, '[data-copy]').addEventListener('click', (e) =>
    copyText(e.currentTarget as HTMLButtonElement, connect.uri),
  )
  connect.signer.then(done, () => {
    if (!abort.signal.aborted) showError(t.remoteUnreachable)
  })

  const onSubmit = (form: HTMLFormElement, login: (value: string) => Promise<unknown>, failure: (e: unknown) => string) => {
    const input = $<HTMLInputElement>(form, 'input')
    const submit = $<HTMLButtonElement>(form, 'button')
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      showError()
      submit.disabled = true
      submit.textContent = t.connecting
      try {
        await login(input.value)
        done()
      } catch (e) {
        if (dialog.open) showError(failure(e))
      } finally {
        submit.disabled = false
        submit.textContent = t.connect
      }
    })
  }

  onSubmit(
    $(dialog, '[data-bunker]'),
    (value) => useBunker(value, (url) => showError(t.authNeeded, ' ', authLink(url))),
    (e) => (e instanceof InvalidInput ? t.bunkerInvalid : t.bunkerFailed),
  )
  onSubmit(
    $(dialog, '[data-key]'),
    async (value) => usePrivateKey(value),
    () => t.nsecInvalid,
  )

  document.body.append(dialog)
  dialog.showModal()
}

function authLink(url: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener'
  link.textContent = t.openAuthPage
  return link
}
