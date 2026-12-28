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

export interface RequestOptions {
  // Gives up on the answer: nothing else puts a limit on the wait.
  signal?: AbortSignal
  // Runs when a remote signer does not answer by itself, so it must be asking the person.
  onwaiting?: () => void
}

export interface Signer {
  pubkey: string
  kind: SignerKind
  sign(template: EventTemplate, options?: RequestOptions): Promise<VerifiedEvent>
}

type Account =
  | { kind: 'extension'; pubkey: string }
  | { kind: 'key'; pubkey: string; secretKey: string }
  | { kind: 'bunker'; pubkey: string; clientKey: string; pointer: BunkerPointer }

export type SavedAccount = Pick<Account, 'kind' | 'pubkey'>

export class InvalidInput extends Error {}

const ANONYMOUS_KEY = 'onair:secret-key'
const ACCOUNTS = 'onair:accounts'
const CURRENT = 'onair:account'
const LEGACY_MODE = 'onair:signer'
const LEGACY_KEY = 'onair:imported-key'
const LEGACY_BUNKER = 'onair:bunker'

// NIP-98 for the WHIP request, the live event, the chat.
const PERMS = [27235, LIVE_KIND, CHAT_KIND].map((kind) => `sign_event:${kind}`)

// nostr-tools gives up after 30 seconds, when the person may still be reading the request.
const NO_LIMIT = { timeout: 0, authTimeout: 0 }
const ANSWERS_BY_ITSELF_MS = 1500

let current: Signer | undefined
let bunker: BunkerSigner | undefined

export function signer(): Signer {
  return (current ??= keySigner(anonymousKey(), 'anonymous'))
}

export function accounts(): SavedAccount[] {
  return load().map(({ kind, pubkey }) => ({ kind, pubkey }))
}

export function useLocalSigner(): Signer {
  localStorage.removeItem(CURRENT)
  closeBunker()
  return (current = keySigner(anonymousKey(), 'anonymous'))
}

export async function switchTo(pubkey: string): Promise<Signer> {
  const account = load().find((a) => a.pubkey === pubkey)
  if (!account) throw new Error('Unknown account')
  if (account.kind === 'extension') return useExtensionSigner()
  localStorage.setItem(CURRENT, pubkey)
  return open(account)
}

// Logging out of the signer in use falls back to the anonymous identity.
export function forget(pubkey: string) {
  save(load().filter((a) => a.pubkey !== pubkey))
  if (current?.kind !== 'anonymous' && current?.pubkey === pubkey) useLocalSigner()
}

export async function useExtensionSigner(): Promise<Signer> {
  const nostr = window.nostr
  if (!nostr) throw new Error('No NIP-07 extension')
  return activate({ kind: 'extension', pubkey: await nostr.getPublicKey() })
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
  return activate({ kind: 'key', pubkey: getPublicKey(secretKey), secretKey: bytesToHex(secretKey) })
}

// Takes a bunker:// URL or a NIP-05 address that publishes one.
export async function useBunker(input: string, onauth: (url: string) => void, options: RequestOptions = {}): Promise<Signer> {
  const pointer = await parseBunkerInput(input.trim())
  if (!pointer) throw new InvalidInput()
  options.signal?.throwIfAborted()
  const clientKey = generateSecretKey()
  const remote = BunkerSigner.fromBunker(clientKey, pointer, {
    pool,
    onauth: (url) => isWebPage(url) && onauth(url),
    ...NO_LIMIT,
  })
  try {
    // BunkerSigner.connect() cannot ask for permissions.
    await answer(remote.sendRequest('connect', [pointer.pubkey, pointer.secret ?? '', PERMS.join(',')]), options)
  } catch (e) {
    void remote.close()
    throw e
  }
  return adopt(remote, clientKey, options)
}

// The signer app scans or opens `uri`; `signer` settles once it has connected and given its public key.
export function nostrConnect(options: RequestOptions & { signal: AbortSignal }): { uri: string; signer: Promise<Signer> } {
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
  const connected = BunkerSigner.fromURI(clientKey, uri, { pool, onauth: openAuth, ...NO_LIMIT }, options.signal)
  return { uri, signer: connected.then((remote) => adopt(remote, clientKey, options)) }
}

export async function restoreSigner(): Promise<Signer> {
  try {
    if (localStorage.getItem(LEGACY_MODE)) return await restoreLegacy()
    const account = load().find((a) => a.pubkey === localStorage.getItem(CURRENT))
    if (account?.kind === 'extension') {
      if (await extensionAvailable()) return await useExtensionSigner()
    } else if (account) return open(account)
  } catch {}
  return signer()
}

// Before accounts, the one signer in use was kept under these keys.
async function restoreLegacy(): Promise<Signer> {
  const mode = localStorage.getItem(LEGACY_MODE)
  const key = localStorage.getItem(LEGACY_KEY)
  const session = localStorage.getItem(LEGACY_BUNKER)
  ;[LEGACY_MODE, LEGACY_KEY, LEGACY_BUNKER].forEach((item) => localStorage.removeItem(item))
  if (mode === 'key' && key) return activate({ kind: 'key', pubkey: getPublicKey(hexToBytes(key)), secretKey: key })
  if (mode === 'bunker' && session) return activate({ kind: 'bunker', ...JSON.parse(session) })
  if (mode === 'extension' && (await extensionAvailable())) return useExtensionSigner()
  return signer()
}

// Extensions inject window.nostr some time after the page loads.
export async function extensionAvailable(waitMs = 800): Promise<boolean> {
  const deadline = Date.now() + waitMs
  while (!window.nostr && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
  return Boolean(window.nostr)
}

async function adopt(remote: BunkerSigner, clientKey: Uint8Array, options: RequestOptions): Promise<Signer> {
  let pubkey: string
  try {
    pubkey = await answer(remote.getPublicKey(), options)
  } catch (e) {
    void remote.close()
    throw e
  }
  return activate({ kind: 'bunker', pubkey, clientKey: bytesToHex(clientKey), pointer: { ...remote.bp, secret: null } }, remote)
}

// One account per pubkey, and one for the extension, which signs with whatever key it holds now.
function activate(account: Account, remote?: BunkerSigner): Signer {
  const list = load().filter((a) => !(a.kind === 'extension' && account.kind === 'extension' && a.pubkey !== account.pubkey))
  const index = list.findIndex((a) => a.pubkey === account.pubkey)
  if (index < 0) list.push(account)
  else list[index] = account
  save(list)
  localStorage.setItem(CURRENT, account.pubkey)
  return open(account, remote)
}

function open(account: Account, remote?: BunkerSigner): Signer {
  closeBunker()
  const { pubkey } = account
  switch (account.kind) {
    case 'key':
      return (current = keySigner(hexToBytes(account.secretKey), 'key'))
    case 'extension':
      return (current = {
        pubkey,
        kind: 'extension',
        sign: async (template, { signal } = {}) => answer(window.nostr!.signEvent(template), { signal }),
      })
    case 'bunker': {
      const signer = (bunker =
        remote ??
        BunkerSigner.fromBunker(hexToBytes(account.clientKey), account.pointer, { pool, onauth: openAuth, ...NO_LIMIT }))
      return (current = { pubkey, kind: 'bunker', sign: (template, options) => answer(signer.signEvent(template), options) })
    }
  }
}

async function answer<T>(request: Promise<T>, { signal, onwaiting }: RequestOptions = {}): Promise<T> {
  const timer = setTimeout(() => onwaiting?.(), ANSWERS_BY_ITSELF_MS)
  let giveUp = () => {}
  const aborted = new Promise<never>((_, reject) => {
    giveUp = () => reject(signal?.reason)
    if (signal?.aborted) giveUp()
    signal?.addEventListener('abort', giveUp)
  })
  try {
    return await Promise.race([aborted, request])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', giveUp)
  }
}

function closeBunker() {
  void bunker?.close()
  bunker = undefined
}

function load(): Account[] {
  try {
    const list = JSON.parse(localStorage.getItem(ACCOUNTS) ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function save(list: Account[]) {
  localStorage.setItem(ACCOUNTS, JSON.stringify(list))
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
