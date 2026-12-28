import { t } from './i18n'

export function $<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`Missing ${selector}`)
  return element
}

export const LAMP_FACE = '<span class="lamp-face"><span class="lamp-text">ON AIR</span></span>'

export function setRoom(mode: 'wall' | 'studio') {
  document.body.dataset.room = mode
}

export function formatClock(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

export async function copyText(button: HTMLButtonElement, text: string) {
  const label = button.textContent
  try {
    await navigator.clipboard.writeText(text)
    button.textContent = t.copied
  } catch {
    button.textContent = t.copyFailed
  }
  setTimeout(() => (button.textContent = label), 2000)
}

// Tells the person to open their signer, with a way out, since nothing else ends the wait.
export function showWaiting(line: HTMLElement, cancel: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'link'
  button.textContent = t.cancel
  button.addEventListener('click', cancel)
  line.replaceChildren(t.approveInSigner, ' ', button)
  line.hidden = false
}
