import { renderSVG } from 'uqr'
import { t } from './i18n'
import { displayName, onProfiles } from './nostr'
import {
  InvalidInput,
  accounts,
  extensionAvailable,
  forget,
  nostrConnect,
  signer,
  switchTo,
  useBunker,
  useExtensionSigner,
  useLocalSigner,
  usePrivateKey,
} from './signer'
import { $, copyText, showWaiting } from './ui'

interface IdentityTexts {
  anonymous: string
  named: (name: string) => string
}

// Fills `target` with who signs here, and a button to log in or change identity.
export function showIdentity(target: HTMLElement, texts: IdentityTexts, changed: () => void) {
  const me = signer()
  const text = document.createElement('span')
  text.textContent = me.kind === 'anonymous' ? texts.anonymous : texts.named(displayName(me.pubkey))
  const action = document.createElement('button')
  action.type = 'button'
  action.className = 'link'
  action.textContent = accounts().length ? t.changeIdentity : t.logIn
  action.addEventListener('click', () => chooseIdentity(changed))
  target.replaceChildren(text, action)
}

// The saved accounts when there are any, the login dialog otherwise.
export function chooseIdentity(changed: () => void) {
  if (accounts().length) openAccounts(changed)
  else openLogin(changed)
}

function openAccounts(changed: () => void) {
  const dialog = document.createElement('dialog')
  dialog.className = 'login'
  dialog.setAttribute('aria-labelledby', 'accounts-title')
  dialog.innerHTML = `
    <div class="login-head">
      <h2 id="accounts-title">${t.changeIdentity}</h2>
      <button type="button" class="login-close" aria-label="${t.close}">×</button>
    </div>
    <ul class="accounts"></ul>
    <button type="button" class="button accounts-add">${t.addIdentity}</button>
    <p class="login-error" role="alert" hidden></p>`

  const list = $(dialog, '.accounts')
  const error = $(dialog, '.login-error')
  const methods = { extension: t.nostrExtension, bunker: t.remoteSigner, key: t.privateKey }

  const choose = async (pick: () => unknown) => {
    error.hidden = true
    try {
      await pick()
      dialog.close()
      changed()
    } catch {
      error.textContent = window.nostr ? t.extensionNoKey : t.extensionMissing
      error.hidden = false
    }
  }

  const row = (name: string, method: string, inUse: boolean, pick: () => unknown, logOut?: () => void) => {
    const item = document.createElement('li')
    item.className = 'account'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'account-pick'
    if (inUse) button.setAttribute('aria-current', 'true')
    const label = document.createElement('span')
    label.className = 'account-name'
    label.textContent = name
    const detail = document.createElement('span')
    detail.className = 'account-method'
    detail.textContent = method
    button.append(label, detail)
    button.addEventListener('click', () => (inUse ? dialog.close() : choose(pick)))
    item.append(button)
    if (logOut) {
      const out = document.createElement('button')
      out.type = 'button'
      out.className = 'link account-out'
      out.textContent = t.logOut
      out.setAttribute('aria-label', t.logOutOf(name))
      out.addEventListener('click', logOut)
      item.append(out)
    }
    return item
  }

  const render = () => {
    const me = signer()
    const rows = accounts().map((account) => {
      const inUse = me.kind !== 'anonymous' && me.pubkey === account.pubkey
      const item = row(displayName(account.pubkey), methods[account.kind], inUse, () => switchTo(account.pubkey), () => {
        forget(account.pubkey)
        render()
        $(list, '.account-pick').focus()
        if (inUse) changed()
      })
      item.dataset.pubkey = account.pubkey
      return item
    })
    rows.push(row(t.anonymousName, t.keptInBrowser, me.kind === 'anonymous', useLocalSigner))
    list.replaceChildren(...rows)
  }
  render()

  // Renames in place, so that a focused row keeps the focus.
  const stopProfiles = onProfiles(() => {
    list.querySelectorAll<HTMLElement>('.account[data-pubkey]').forEach((item) => {
      const name = displayName(item.dataset.pubkey!)
      $(item, '.account-name').textContent = name
      $(item, '.account-out').setAttribute('aria-label', t.logOutOf(name))
    })
  })

  dialog.addEventListener('close', () => {
    stopProfiles()
    dialog.remove()
  })
  $(dialog, '.login-close').addEventListener('click', () => dialog.close())
  $(dialog, '.accounts-add').addEventListener('click', () => {
    dialog.close()
    openLogin(changed)
  })

  document.body.append(dialog)
  dialog.showModal()
}

// `changed` runs once another identity is in place. Closing the dialog gives up on a remote signer that has not answered.
function openLogin(changed: () => void) {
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
      <p class="login-waiting" role="status" hidden></p>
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

  const waiting = $(dialog, '.login-waiting')
  const abort = new AbortController()
  let attempt = new AbortController()
  dialog.addEventListener('close', () => {
    abort.abort()
    attempt.abort()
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

  const connect = nostrConnect({ signal: abort.signal, onwaiting: () => showWaiting(waiting, () => dialog.close()) })
  $(dialog, '.login-qr').innerHTML = renderSVG(connect.uri, { whiteColor: '#fff', blackColor: '#231f29', border: 2 })
  $<HTMLAnchorElement>(dialog, '[data-open]').href = connect.uri
  $<HTMLButtonElement>(dialog, '[data-copy]').addEventListener('click', (e) =>
    copyText(e.currentTarget as HTMLButtonElement, connect.uri),
  )
  connect.signer.then(done, () => {
    waiting.hidden = true
    if (!abort.signal.aborted) showError(t.remoteUnreachable)
  })

  const onSubmit = (form: HTMLFormElement, login: (value: string) => Promise<unknown>, failure: (e: unknown) => string | undefined) => {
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
        const message = failure(e)
        if (dialog.open) showError(...(message ? [message] : []))
      } finally {
        submit.disabled = false
        submit.textContent = t.connect
      }
    })
  }

  const cancelAttempt = () => {
    attempt.abort()
    $(dialog, '#bunker-input').focus()
  }
  onSubmit(
    $(dialog, '[data-bunker]'),
    async (value) => {
      attempt = new AbortController()
      try {
        await useBunker(value, (url) => showError(t.authNeeded, ' ', authLink(url)), {
          signal: attempt.signal,
          onwaiting: () => showWaiting(waiting, cancelAttempt),
        })
      } finally {
        waiting.hidden = true
      }
    },
    (e) => {
      if (attempt.signal.aborted) return undefined
      return e instanceof InvalidInput ? t.bunkerInvalid : t.bunkerFailed
    },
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
