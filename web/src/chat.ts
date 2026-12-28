import type { Event } from 'nostr-tools/pure'
import { lang, t } from './i18n'
import { showIdentity } from './login'
import { CHAT_KIND, chatTemplate, displayName, onProfiles, pool, publish } from './nostr'
import { signer } from './signer'
import { $, showWaiting } from './ui'
import { ZAP_KIND, parseZap, zapIssuer } from './zaps'

interface ChatOptions {
  address: string
  relays: string[]
  host: string
  emptyText: string
  // Lets the person log in or out from the chat. Off in the studio, where the host must stay who the live says.
  identity?: boolean
}

export function mountChat(container: HTMLElement, { address, relays, host, emptyText, identity }: ChatOptions): () => void {
  container.innerHTML = `
    <h2 class="chat-heading">${t.chat}</h2>
    <ol class="chat-log"></ol>
    <p class="chat-empty"></p>
    <form class="chat-form">
      <label class="visually-hidden" for="chat-input">${t.messageLabel}</label>
      <input id="chat-input" name="message" autocomplete="off" maxlength="500" placeholder="${t.writeMessage}" required>
      <button type="submit" class="button">${t.send}</button>
    </form>
    <p class="chat-waiting" role="status" hidden></p>
    <p class="chat-error" role="alert" hidden></p>
    <p class="chat-identity" hidden></p>`

  const log = $<HTMLOListElement>(container, '.chat-log')
  const empty = $(container, '.chat-empty')
  const form = $<HTMLFormElement>(container, '.chat-form')
  const input = $<HTMLInputElement>(container, '#chat-input')
  const send = $<HTMLButtonElement>(container, 'button[type=submit]')
  const waiting = $(container, '.chat-waiting')
  const error = $(container, '.chat-error')
  const identityLine = $(container, '.chat-identity')
  const seen = new Set<string>()
  empty.textContent = emptyText

  const renderIdentity = () => {
    if (!identity) return
    identityLine.hidden = false
    showIdentity(identityLine, { anonymous: t.chatAnonymous, named: t.chatAs }, () => {
      error.hidden = true
      renderIdentity()
    })
  }
  renderIdentity()

  const show = (event: Event, item: HTMLLIElement, mine = false) => {
    if (seen.has(event.id)) return
    seen.add(event.id)
    empty.hidden = true
    item.dataset.at = String(event.created_at)
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    const later = [...log.children].find((li) => Number((li as HTMLElement).dataset.at) > event.created_at)
    log.insertBefore(item, later ?? null)
    if (atBottom || mine) log.scrollTop = log.scrollHeight
  }

  const add = (event: Event) => {
    if (!event.content.trim()) return
    const item = document.createElement('li')
    item.className = event.pubkey === host ? 'chat-message is-host' : 'chat-message'
    item.append(authorOf(event.pubkey), ' ', textOf(event.content))
    show(event, item, event.pubkey === signer().pubkey)
  }

  const issuer = zapIssuer(host)
  const addZap = (receipt: Event, key: string | undefined) => {
    const zap = key && parseZap(receipt, host, key)
    if (!zap) return
    const item = document.createElement('li')
    item.className = 'chat-message chat-zap'
    const amount = document.createElement('span')
    amount.className = 'chat-zap-amount'
    amount.textContent = t.zapped(new Intl.NumberFormat(lang).format(zap.sats))
    item.append(authorOf(zap.sender), ' ', amount)
    if (zap.comment) item.append(' ', textOf(zap.comment))
    show(receipt, item)
  }

  let historyLoaded = () => {}
  const history = new Promise<void>((resolve) => (historyLoaded = resolve))
  // Announce new messages only, not the history, whose zaps wait for the issuer.
  void Promise.all([history, issuer]).then(() => log.setAttribute('aria-live', 'polite'))

  const subscription = pool.subscribe(
    relays,
    { kinds: [CHAT_KIND, ZAP_KIND], '#a': [address], limit: 200 },
    {
      onevent: (event) => (event.kind === ZAP_KIND ? void issuer.then((key) => addZap(event, key)) : add(event)),
      oneose: () => historyLoaded(),
    },
  )

  const stopProfiles = onProfiles(() => {
    log.querySelectorAll<HTMLElement>('.chat-author').forEach((author) => {
      author.textContent = displayName(author.dataset.pubkey!)
    })
    renderIdentity()
  })

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const content = input.value.trim()
    if (!content) return
    send.disabled = input.readOnly = true
    error.hidden = true
    const cancel = new AbortController()
    try {
      let event
      try {
        event = await signer().sign(chatTemplate(address, content, relays[0]), {
          signal: cancel.signal,
          onwaiting: () => showWaiting(waiting, () => cancel.abort()),
        })
      } catch {
        if (cancel.signal.aborted) return
        throw new Error(t.messageNotSigned)
      } finally {
        waiting.hidden = true
      }
      try {
        await publish(relays, event)
      } catch {
        throw new Error(t.messageNotPublished)
      }
      add(event)
      input.value = ''
    } catch (e) {
      error.textContent = (e as Error).message
      error.hidden = false
    } finally {
      send.disabled = input.readOnly = false
      input.focus()
    }
  })

  return () => {
    subscription.close()
    stopProfiles()
  }
}

function authorOf(pubkey: string): HTMLSpanElement {
  const author = document.createElement('span')
  author.className = 'chat-author'
  author.dataset.pubkey = pubkey
  author.textContent = displayName(pubkey)
  return author
}

function textOf(content: string): HTMLSpanElement {
  const text = document.createElement('span')
  text.className = 'chat-text'
  text.textContent = content
  return text
}
