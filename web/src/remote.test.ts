import { finalizeEvent, generateSecretKey, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure'
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { pool } from './nostr'
import { signer, useBunker, useLocalSigner } from './signer'

const MINUTES = 60_000
const key = generateSecretKey()
const pubkey = getPublicKey(key)
const address = `bunker://${pubkey}?relay=wss://relay.example`
const message: EventTemplate = { kind: 1311, created_at: 1_700_000_000, tags: [], content: 'hi' }

interface Request {
  method: string
  approve: () => void
}

// A signer app at the other end of the relay, which answers a request only once `approve` runs.
let requests: Request[]

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useLocalSigner()
  requests = []
  let deliver: (event: Event) => void = () => {}
  vi.spyOn(pool, 'subscribe').mockImplementation((_relays, _filter, params) => {
    deliver = (event) => params.onevent?.(event)
    return { close: () => {} }
  })
  vi.spyOn(pool, 'publish').mockImplementation((_relays, event) => {
    const conversation = getConversationKey(key, event.pubkey)
    const { id, method, params } = JSON.parse(decrypt(event.content, conversation))
    const result = () => {
      if (method === 'get_public_key') return pubkey
      return method === 'sign_event' ? JSON.stringify(finalizeEvent(JSON.parse(params[0]), key)) : 'ack'
    }
    const approve = () => {
      const content = encrypt(JSON.stringify({ id, result: result() }), conversation)
      deliver(finalizeEvent({ kind: 24133, created_at: 0, tags: [['p', event.pubkey]], content }, key))
    }
    requests.push({ method, approve })
    return [Promise.resolve('')]
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const approveNext = async (method: string) => {
  await vi.waitFor(() => expect(requests[0]?.method).toBe(method))
  requests.shift()!.approve()
}

async function logIn() {
  const login = useBunker(address, () => {})
  await approveNext('connect')
  await approveNext('get_public_key')
  return login
}

test('a person has all the time to approve a login', async () => {
  const login = useBunker(address, () => {})
  await vi.advanceTimersByTimeAsync(20 * MINUTES)
  await approveNext('connect')
  await vi.advanceTimersByTimeAsync(20 * MINUTES)
  await approveNext('get_public_key')
  expect((await login).pubkey).toBe(pubkey)
  expect(signer().kind).toBe('bunker')
})

test('a login cancelled before the approval changes nothing, even if the approval comes later', async () => {
  const cancel = new AbortController()
  const login = useBunker(address, () => {}, { signal: cancel.signal })
  const failure = expect(login).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(MINUTES)
  cancel.abort()
  await failure
  await approveNext('connect')
  await vi.advanceTimersByTimeAsync(MINUTES)
  expect(requests).toEqual([])
  expect(signer().kind).toBe('anonymous')
})

test('a person has all the time to approve a signature, and is told that it waits for them', async () => {
  const me = await logIn()
  const onwaiting = vi.fn()
  const signature = me.sign(message, { onwaiting })
  await vi.advanceTimersByTimeAsync(20 * MINUTES)
  expect(onwaiting).toHaveBeenCalledOnce()
  await approveNext('sign_event')
  expect((await signature).pubkey).toBe(pubkey)
})

test('a signer that approves by itself asks nothing of the person', async () => {
  const me = await logIn()
  const onwaiting = vi.fn()
  const signature = me.sign(message, { onwaiting })
  await approveNext('sign_event')
  await signature
  await vi.advanceTimersByTimeAsync(MINUTES)
  expect(onwaiting).not.toHaveBeenCalled()
})

test('giving up on a signature leaves the signer usable', async () => {
  const me = await logIn()
  const cancel = new AbortController()
  const failure = expect(me.sign(message, { signal: cancel.signal })).rejects.toThrow()
  cancel.abort()
  await failure
  requests = []
  const signature = me.sign(message)
  await approveNext('sign_event')
  expect((await signature).content).toBe('hi')
})
