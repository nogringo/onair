import { finalizeEvent, generateSecretKey, getPublicKey, type EventTemplate, type VerifiedEvent } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import * as nip19 from 'nostr-tools/nip19'
import { BunkerSigner, createNostrConnectURI, parseBunkerInput, type BunkerPointer } from 'nostr-tools/nip46'
import type { WindowNostr } from 'nostr-tools/nip07'
import { CONNECT_RELAYS } from './config'
import { CHAT_KIND, LIVE_KIND, pool } from './nostr'

declare global {
  interface Window {
    nostr?: WindowNostr
  }
}

export type SignerKind = 'anonymous' | 'extension' | 'bunker' | 'key'

export interface Signer {
  pubkey: string
  kind: SignerKind
  sign(template: EventTemplate): Promise<VerifiedEvent>
}

interface BunkerSession {
  clientKey: string
  pointer: BunkerPointer
  pubkey: string
}

export class InvalidInput extends Error {}

const ANONYMOUS_KEY = 'onair:secret-key'
const IMPORTED_KEY = 'onair:imported-key'
const BUNKER = 'onair:bunker'
const MODE = 'onair:signer'

// NIP-98 for the WHIP request, the live event, the chat.
const PERMS = [27235, LIVE_KIND, CHAT_KIND].map((kind) => `sign_event:${kind}`)

let current: Signer | undefined
let bunker: BunkerSigner | undefined

export function signer(): Signer {
  return (current ??= keySigner(anonymousKey(), 'anonymous'))
}

export function useLocalSigner(): Signer {
  return set(keySigner(anonymousKey(), 'anonymous'))
}

export async function useExtensionSigner(): Promise<Signer> {
  const nostr = window.nostr
  if (!nostr) throw new Error('No NIP-07 extension')
  const pubkey = await nostr.getPublicKey()
  return set({ pubkey, kind: 'extension', sign: (template) => nostr.signEvent(template) })
}

export function usePrivateKey(nsec: string): Signer {
  let secretKey: Uint8Array
  try {
    const decoded = nip19.decode(nsec.trim())
    if (decoded.type !== 'nsec') throw new Error()
    secretKey = decoded.data
  } catch {
    throw new InvalidInput()
  }
  set(keySigner(secretKey, 'key'))
  localStorage.setItem(IMPORTED_KEY, bytesToHex(secretKey))
  return current!
}

// Takes a bunker:// URL or a NIP-05 address that publishes one.
export async function useBunker(input: string, onauth: (url: string) => void): Promise<Signer> {
  const pointer = await parseBunkerInput(input.trim())
  if (!pointer) throw new InvalidInput()
  const clientKey = generateSecretKey()
  const remote = BunkerSigner.fromBunker(clientKey, pointer, { pool, onauth: (url) => isWebPage(url) && onauth(url) })
  try {
    // BunkerSigner.connect() cannot ask for permissions.
    await remote.sendRequest('connect', [pointer.pubkey, pointer.secret ?? '', PERMS.join(',')])
  } catch (e) {
    void remote.close()
    throw e
  }
  return adopt(remote, clientKey)
}

// The signer app scans or opens `uri`; `signer` settles once it has connected, or fails when `abort` fires.
export function nostrConnect(abort: AbortSignal): { uri: string; signer: Promise<Signer> } {
  const clientKey = generateSecretKey()
  const uri = createNostrConnectURI({
    clientPubkey: getPublicKey(clientKey),
    relays: CONNECT_RELAYS,
    secret: bytesToHex(crypto.getRandomValues(new Uint8Array(16))),
    perms: PERMS,
    name: 'On Air',
    url: location.origin,
    image: `${location.origin}/icon.png`,
  })
  const connected = BunkerSigner.fromURI(clientKey, uri, { pool, onauth: openAuth }, abort)
  return { uri, signer: connected.then((remote) => adopt(remote, clientKey)) }
}

export async function restoreSigner(): Promise<Signer> {
  try {
    switch (localStorage.getItem(MODE)) {
      case 'extension':
        if (await extensionAvailable()) return await useExtensionSigner()
        break
      case 'key':
        return (current = keySigner(hexToBytes(localStorage.getItem(IMPORTED_KEY) ?? ''), 'key'))
      case 'bunker': {
        const session = JSON.parse(localStorage.getItem(BUNKER) ?? '') as BunkerSession
        const remote = BunkerSigner.fromBunker(hexToBytes(session.clientKey), session.pointer, { pool, onauth: openAuth })
        bunker = remote
        return (current = { pubkey: session.pubkey, kind: 'bunker', sign: (template) => remote.signEvent(template) })
      }
    }
  } catch {}
  return signer()
}

// Extensions inject window.nostr some time after the page loads.
export async function extensionAvailable(waitMs = 800): Promise<boolean> {
  const deadline = Date.now() + waitMs
  while (!window.nostr && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
  return Boolean(window.nostr)
}

async function adopt(remote: BunkerSigner, clientKey: Uint8Array): Promise<Signer> {
  let pubkey: string
  try {
    pubkey = await remote.getPublicKey()
  } catch (e) {
    void remote.close()
    throw e
  }
  set({ pubkey, kind: 'bunker', sign: (template) => remote.signEvent(template) })
  bunker = remote
  const session: BunkerSession = { clientKey: bytesToHex(clientKey), pointer: { ...remote.bp, secret: null }, pubkey }
  localStorage.setItem(BUNKER, JSON.stringify(session))
  return current!
}

function set(next: Signer): Signer {
  void bunker?.close()
  bunker = undefined
  localStorage.removeItem(IMPORTED_KEY)
  localStorage.removeItem(BUNKER)
  if (next.kind === 'anonymous') localStorage.removeItem(MODE)
  else localStorage.setItem(MODE, next.kind)
  return (current = next)
}

function openAuth(url: string) {
  if (isWebPage(url)) window.open(url, '_blank', 'noopener')
}

// The signer picks the auth URL: a javascript: one would run with this page's keys.
function isWebPage(url: string): boolean {
  try {
    return ['https:', 'http:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

function anonymousKey(): Uint8Array {
  let hex = localStorage.getItem(ANONYMOUS_KEY)
  if (!hex) {
    hex = bytesToHex(generateSecretKey())
    localStorage.setItem(ANONYMOUS_KEY, hex)
  }
  return hexToBytes(hex)
}

function keySigner(secretKey: Uint8Array, kind: 'anonymous' | 'key'): Signer {
  return {
    pubkey: getPublicKey(secretKey),
    kind,
    sign: async (template) => finalizeEvent(template, secretKey),
  }
}
