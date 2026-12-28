import { verifyEvent } from 'nostr-tools/pure'

export const STREAM_PATH = /^live\/([0-9a-f]{64})\/[A-Za-z0-9_-]{1,64}$/
const MAX_CLOCK_SKEW = 60
// The page dates the event before it asks for the signature, and the person may take minutes to approve it.
const MAX_AGE = 10 * 60

// Request body of MediaMTX's authMethod: http, see docs/2-features/05-authentication.md in its repo.
// Viewers read over HLS only: nothing links to WHEP, and each WHEP viewer would cost a WebRTC session.
export function authorize(request, allowed, now) {
  if (request.action === 'read') return request.protocol === 'hls'
  if (request.action !== 'publish' || request.protocol !== 'webrtc') return false

  const owner = STREAM_PATH.exec(request.path ?? '')?.[1]
  if (!owner || !allowed(owner)) return false
  return validToken(request.token, { pubkey: owner, method: 'POST', path: `/${request.path}/whip` }, now)
}

// NIP-98: a kind 27235 event signed by `pubkey`, made for this method and URL path less than 10 minutes ago.
export function validToken(token, { pubkey, method, path }, now = Math.floor(Date.now() / 1000)) {
  const event = decodeToken(token)
  if (!event || !verifyEvent(event)) return false
  if (event.kind !== 27235 || event.pubkey !== pubkey) return false
  const age = now - event.created_at
  if (age > MAX_AGE || age < -MAX_CLOCK_SKEW) return false

  const tag = (name) => event.tags.find((t) => t[0] === name)?.[1]
  if (tag('method')?.toUpperCase() !== method) return false
  try {
    return new URL(tag('u')).pathname === path
  } catch {
    return false
  }
}

// A kind 30311 event that ends the live at `path`, signed by the owner of the path.
export function isEnding(event, path) {
  const [, owner, d] = /^live\/([0-9a-f]{64})\/(.+)$/.exec(path) ?? []
  if (!owner || !Array.isArray(event?.tags)) return false
  const tag = (name) => event.tags.find((t) => Array.isArray(t) && t[0] === name)?.[1]
  return (
    event.kind === 30311 && event.pubkey === owner && tag('d') === d && tag('status') === 'ended' && verifyEvent(event)
  )
}

function decodeToken(token) {
  if (!token) return null
  try {
    const json = Buffer.from(token.replace(/^Nostr\s+/i, ''), 'base64').toString('utf8')
    const event = JSON.parse(json)
    return Array.isArray(event?.tags) ? event : null
  } catch {
    return null
  }
}
