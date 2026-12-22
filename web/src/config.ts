const DEFAULT_RELAYS = [
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://relay.ditto.pub',
  'wss://relay.snort.social',
]

export const PROFILE_RELAYS = ['wss://purplepag.es']

// Where the nostrconnect:// handshake with a NIP-46 signer app happens.
export const CONNECT_RELAYS = ['wss://promenade.fiatjaf.com', 'wss://relay.ditto.pub', 'wss://relay.primal.net']

export const RELAYS: string[] = import.meta.env.VITE_RELAYS
  ? import.meta.env.VITE_RELAYS.split(',').map((r: string) => r.trim()).filter(Boolean)
  : DEFAULT_RELAYS

export const MEDIA_URL: string = (import.meta.env.VITE_MEDIA_URL || location.origin).replace(/\/+$/, '')

export const REFRESH_EVERY_MS = 10 * 60 * 1000

export const COUNT_VIEWERS_EVERY_MS = 60 * 1000

export const ALLOWLIST_PAGE = 'https://github.com/nogringo/nostr-allowlist'

export const SOURCE_CODE_PAGE = 'https://github.com/nogringo/onair'
