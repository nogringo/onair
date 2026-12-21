import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate, type VerifiedEvent } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import type { WindowNostr } from 'nostr-tools/nip07'

declare global {
  interface Window {
    nostr?: WindowNostr
  }
}

export interface Signer {
  pubkey: string
  viaExtension: boolean
  sign(template: EventTemplate): Promise<VerifiedEvent>
}

const SECRET_KEY = 'onair:secret-key'
const MODE = 'onair:signer'

let current: Signer | undefined

export function signer(): Signer {
  return (current ??= localSigner())
}

export function useLocalSigner(): Signer {
  localStorage.removeItem(MODE)
  return (current = localSigner())
}

export async function useExtensionSigner(): Promise<Signer> {
  const nostr = window.nostr
  if (!nostr) throw new Error('No NIP-07 extension')
  const pubkey = await nostr.getPublicKey()
  localStorage.setItem(MODE, 'extension')
  return (current = { pubkey, viaExtension: true, sign: (template) => nostr.signEvent(template) })
}

export async function restoreSigner(): Promise<Signer> {
  if (localStorage.getItem(MODE) === 'extension' && (await extensionAvailable())) {
    try {
      return await useExtensionSigner()
    } catch {}
  }
  return signer()
}

// Extensions inject window.nostr some time after the page loads.
export async function extensionAvailable(waitMs = 800): Promise<boolean> {
  const deadline = Date.now() + waitMs
  while (!window.nostr && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
  return Boolean(window.nostr)
}

function localSigner(): Signer {
  let hex = localStorage.getItem(SECRET_KEY)
  if (!hex) {
    hex = bytesToHex(generateSecretKey())
    localStorage.setItem(SECRET_KEY, hex)
  }
  const secretKey = hexToBytes(hex)
  return {
    pubkey: getPublicKey(secretKey),
    viaExtension: false,
    sign: async (template) => finalizeEvent(template, secretKey),
  }
}
