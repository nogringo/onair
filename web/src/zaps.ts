import { bech32, utf8 } from '@scure/base'
import { getSatoshisAmountFromBolt11, validateZapRequest } from 'nostr-tools/nip57'
import type { Event } from 'nostr-tools/pure'
import { PROFILE_RELAYS, RELAYS } from './config'
import { pool, unique } from './nostr'

export const ZAP_KIND = 9735

export interface Zap {
  sender: string
  sats: number
  comment: string
}

const tag = (event: Event, name: string) => event.tags.find((t) => t[0] === name)?.[1]

// NIP-57 appendix F: the recipient's LNURL server signed the receipt, for the amount the zap request asked.
export function parseZap(receipt: Event, recipient: string, issuer: string): Zap | undefined {
  if (receipt.kind !== ZAP_KIND || receipt.pubkey !== issuer || tag(receipt, 'p') !== recipient) return undefined
  const description = tag(receipt, 'description')
  const bolt11 = tag(receipt, 'bolt11')
  if (!description || !bolt11 || validateZapRequest(description)) return undefined

  const request = JSON.parse(description) as Event
  if (tag(request, 'p') !== recipient) return undefined
  const sats = getSatoshisAmountFromBolt11(bolt11)
  const asked = tag(request, 'amount')
  if (!sats || (asked && Number(asked) !== Math.round(sats * 1000))) return undefined
  return { sender: request.pubkey, sats, comment: request.content.trim() }
}

// The key that signs the zap receipts of `pubkey`, if their lightning address supports zaps.
export async function zapIssuer(pubkey: string): Promise<string | undefined> {
  try {
    const metadata = await pool.get(unique(RELAYS, PROFILE_RELAYS), { kinds: [0], authors: [pubkey] }, { maxWait: 4000 })
    const url = metadata && lnurlOf(JSON.parse(metadata.content))
    if (!url) return undefined
    const body = await (await fetch(url, { signal: AbortSignal.timeout(5000) })).json()
    return body.allowsNostr && /^[0-9a-f]{64}$/.test(body.nostrPubkey) ? body.nostrPubkey : undefined
  } catch {
    return undefined
  }
}

export function lnurlOf({ lud16, lud06 }: { lud16?: unknown; lud06?: unknown }): string | undefined {
  if (typeof lud16 === 'string') {
    const [name, domain, extra] = lud16.trim().split('@')
    if (name && domain && extra === undefined) return `https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`
  }
  if (typeof lud06 === 'string') {
    const decoded = bech32.decodeUnsafe(lud06.trim().toLowerCase(), 2000)
    const url = decoded && utf8.encode(bech32.fromWords(decoded.words))
    if (url?.startsWith('https://')) return url
  }
  return undefined
}
