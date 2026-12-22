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

async function adopt(remote: BunkerSigner, clientKey: Uint8Array): Promise<Signer> {
  let pubkey: string
  try {
    pubkey = await remote.getPublicKey()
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
      return (current = { pubkey, kind: 'extension', sign: async (template) => window.nostr!.signEvent(template) })
    case 'bunker': {
      const signer = (bunker = remote ?? BunkerSigner.fromBunker(hexToBytes(account.clientKey), account.pointer, { pool, onauth: openAuth }))
      return (current = { pubkey, kind: 'bunker', sign: (template) => signer.signEvent(template) })
    }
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
