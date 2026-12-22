import * as nip19 from 'nostr-tools/nip19'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { beforeEach, expect, test } from 'vitest'
import { accounts, forget, restoreSigner, signer, switchTo, useLocalSigner, usePrivateKey } from './signer'

const alice = generateSecretKey()
const bob = generateSecretKey()
const nsec = (key: Uint8Array) => nip19.nsecEncode(key)

beforeEach(() => {
  localStorage.clear()
  useLocalSigner()
})

test('each login adds an account, and the last one signs', () => {
  usePrivateKey(nsec(alice))
  usePrivateKey(nsec(bob))
  expect(accounts()).toEqual([
    { kind: 'key', pubkey: getPublicKey(alice) },
    { kind: 'key', pubkey: getPublicKey(bob) },
  ])
  expect(signer().pubkey).toBe(getPublicKey(bob))
})

test('logging in again with the same key keeps one account', () => {
  usePrivateKey(nsec(alice))
  usePrivateKey(nsec(alice))
  expect(accounts()).toHaveLength(1)
})

test('switching changes the signer, and survives a reload', async () => {
  usePrivateKey(nsec(alice))
  usePrivateKey(nsec(bob))
  await switchTo(getPublicKey(alice))
  const event = await signer().sign({ kind: 1311, created_at: 0, tags: [], content: '' })
  expect(event.pubkey).toBe(getPublicKey(alice))
  useLocalSigner()
  localStorage.setItem('onair:account', getPublicKey(alice))
  expect((await restoreSigner()).pubkey).toBe(getPublicKey(alice))
})

test('the anonymous identity keeps the accounts', () => {
  usePrivateKey(nsec(alice))
  useLocalSigner()
  expect(signer().kind).toBe('anonymous')
  expect(accounts()).toHaveLength(1)
})

test('logging out of the account in use goes back to the anonymous identity', () => {
  usePrivateKey(nsec(alice))
  usePrivateKey(nsec(bob))
  forget(getPublicKey(alice))
  expect(signer().pubkey).toBe(getPublicKey(bob))
  forget(getPublicKey(bob))
  expect(signer().kind).toBe('anonymous')
  expect(accounts()).toEqual([])
})

test('the single signer of earlier versions becomes an account', async () => {
  localStorage.setItem('onair:signer', 'key')
  localStorage.setItem('onair:imported-key', bytesToHex(alice))
  expect((await restoreSigner()).pubkey).toBe(getPublicKey(alice))
  expect(accounts()).toEqual([{ kind: 'key', pubkey: getPublicKey(alice) }])
  expect(localStorage.getItem('onair:imported-key')).toBeNull()
})
