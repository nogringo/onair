import type { Event } from 'nostr-tools/pure'
import { CHAT_KIND, chatTemplate, displayName, onProfiles, pool, publish } from './nostr'
import { signer } from './signer'
import { $ } from './ui'

interface ChatOptions {
  address: string
  relays: string[]
  host: string
  emptyText: string
}

export function mountChat(container: HTMLElement, { address, relays, host, emptyText }: ChatOptions): () => void {
  container.innerHTML = `
    <h2 class="chat-heading">Discussion</h2>
    <ol class="chat-log"></ol>
    <p class="chat-empty"></p>
    <form class="chat-form">
      <label class="visually-hidden" for="chat-input">Message</label>
      <input id="chat-input" name="message" autocomplete="off" maxlength="500" placeholder="Écrire un message" required>
      <button type="submit" class="button">Envoyer</button>
    </form>
    <p class="chat-error" role="alert" hidden></p>`

  const log = $<HTMLOListElement>(container, '.chat-log')
  const empty = $(container, '.chat-empty')
  const form = $<HTMLFormElement>(container, '.chat-form')
  const input = $<HTMLInputElement>(container, '#chat-input')
  const send = $<HTMLButtonElement>(container, 'button[type=submit]')
  const error = $(container, '.chat-error')
  const seen = new Set<string>()
  empty.textContent = emptyText

  const add = (event: Event) => {
    if (seen.has(event.id) || !event.content.trim()) return
    seen.add(event.id)
    empty.hidden = true

    const item = document.createElement('li')
    item.className = event.pubkey === host ? 'chat-message is-host' : 'chat-message'
    item.dataset.at = String(event.created_at)
    const author = document.createElement('span')
    author.className = 'chat-author'
    author.dataset.pubkey = event.pubkey
    author.textContent = displayName(event.pubkey)
    const text = document.createElement('span')
    text.className = 'chat-text'
    text.textContent = event.content
    item.append(author, ' ', text)

    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    const later = [...log.children].find((li) => Number((li as HTMLElement).dataset.at) > event.created_at)
    log.insertBefore(item, later ?? null)
    if (atBottom || event.pubkey === signer().pubkey) log.scrollTop = log.scrollHeight
  }

  const subscription = pool.subscribe(
    relays,
    { kinds: [CHAT_KIND], '#a': [address], limit: 200 },
    {
      onevent: add,
      // Announce new messages only, not the history.
      oneose: () => log.setAttribute('aria-live', 'polite'),
    },
  )

  const stopProfiles = onProfiles(() => {
    log.querySelectorAll<HTMLElement>('.chat-author').forEach((author) => {
      author.textContent = displayName(author.dataset.pubkey!)
    })
  })

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const content = input.value.trim()
    if (!content) return
    send.disabled = true
    error.hidden = true
    try {
      let event
      try {
        event = await signer().sign(chatTemplate(address, content, relays[0]))
      } catch {
        throw new Error("Message non envoyé : l'extension a refusé de le signer.")
      }
      try {
        await publish(relays, event)
      } catch {
        throw new Error("Message non envoyé : aucun relais ne l'a accepté. Réessaie dans un instant.")
      }
      add(event)
      input.value = ''
    } catch (e) {
      error.textContent = (e as Error).message
      error.hidden = false
    } finally {
      send.disabled = false
      input.focus()
    }
  })

  return () => {
    subscription.close()
    stopProfiles()
  }
}
