import { bech32, utf8 } from '@scure/base'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { expect, test } from 'vitest'
import { ZAP_KIND, lnurlOf, parseZap } from './zaps'

const host = getPublicKey(generateSecretKey())
const issuerKey = generateSecretKey()
const issuer = getPublicKey(issuerKey)
const senderKey = generateSecretKey()
const sender = getPublicKey(senderKey)
// 10u is 1000 sats. nostr-tools only reads the amount, from an invoice of 50 characters or more.
const bolt11 = `lnbc10u1${'q'.repeat(60)}`

interface ReceiptOptions {
  amount?: string
  recipient?: string
  signer?: Uint8Array
  edit?: (request: Event) => Event
}

function receipt({ amount = '1000000', recipient = host, signer = issuerKey, edit = (r) => r }: ReceiptOptions = {}) {
  const tags = [['p', recipient], ['a', `30311:${host}:abc123`], ['relays', 'wss://relay.example']]
  if (amount) tags.push(['amount', amount])
  const request = edit(finalizeEvent({ kind: 9734, created_at: 1, content: ' merci ', tags }, senderKey))
  return finalizeEvent(
    {
      kind: ZAP_KIND,
      created_at: 2,
      content: '',
      tags: [['p', recipient], ['bolt11', bolt11], ['description', JSON.stringify(request)]],
    },
    signer,
  )
}

test('reads who zapped, how much, and their comment', () => {
  expect(parseZap(receipt(), host, issuer)).toEqual({ sender, sats: 1000, comment: 'merci' })
  expect(parseZap(receipt({ amount: '' }), host, issuer)?.sats).toBe(1000)
})

test("ignores a receipt the recipient's LNURL server did not sign", () => {
  expect(parseZap(receipt({ signer: generateSecretKey() }), host, issuer)).toBeUndefined()
})

test('ignores a receipt for another amount than the zap request asked', () => {
  expect(parseZap(receipt({ amount: '2000000' }), host, issuer)).toBeUndefined()
})

test('ignores a receipt for someone else, or with a forged zap request', () => {
  expect(parseZap(receipt({ recipient: sender }), host, issuer)).toBeUndefined()
  expect(parseZap(receipt({ edit: (r) => ({ ...r, content: 'forged' }) }), host, issuer)).toBeUndefined()
})

test('finds the LNURL of a lightning address or of an lnurl', () => {
  expect(lnurlOf({ lud16: 'alice@example.com' })).toBe('https://example.com/.well-known/lnurlp/alice')
  const lud06 = bech32.encode('lnurl', bech32.toWords(utf8.decode('https://example.com/lnurlp/alice')), 2000)
  expect(lnurlOf({ lud06: lud06.toUpperCase() })).toBe('https://example.com/lnurlp/alice')
  expect(lnurlOf({ lud16: 'not an address' })).toBeUndefined()
  expect(lnurlOf({})).toBeUndefined()
})
