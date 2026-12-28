# On Air

Go live on Nostr from a browser, in one click. It runs at https://onair.uid.ovh.

The page shows a single lamp. Pressing it asks for the camera (or a screen), sends the stream to a MediaMTX server over WebRTC, and publishes a [NIP-53](https://github.com/nostr-protocol/nips/blob/master/53.md) live event (kind 30311) that points to the HLS version of the stream. The live then shows up in the Nostr clients that list live streams, such as zap.stream or Amethyst, and on the site itself at `/naddr1...`, with its chat (kind 1311).

## Using it

- Identity: by default, an anonymous key generated in the browser and kept in `localStorage`. It is enough to write in the chat, not to stream.
- Logging in: with the anonymous identity, the lamp opens a login dialog. Viewers find the same dialog in the chat of a live, to write under their own name. It takes a key in one of three ways:
  - a NIP-07 extension
  - a NIP-46 remote signer, through a `nostrconnect://` QR code or link for a signer app, or a `bunker://` address to paste
  - a pasted `nsec`, which stays in `localStorage` like the anonymous key

  With a remote signer, the site asks permission to sign kinds 27235, 30311 and 1311. Each key logged in this way stays in the browser as an account, one per pubkey (and one for the extension, which signs with whatever key it holds). "Change identity" lists them with the anonymous identity, passes from one to another without logging in again, and logs out of one, which forgets its `nsec` or its remote signer session. The identity in use survives a reload. The site waits for your approval in a remote signer as long as you need, says so, and lets you cancel. Only the thumbnail's request stops after 30 seconds, so that a live does not wait for it.
- Streaming: only keys on the allowlist can go live. The streamer goes live as themselves, and the live event also goes to the write relays of their NIP-65 list. For a key that is not on the list, the lamp stays off and the page says why.
- Sharing a screen: "Switch window" passes to another window without stopping the live. When the shared window closes, or the browser's sharing stops, the live goes on: viewers see a "Back in a moment" screen until the streamer picks another window or ends the live. Before the live is on air, it stops instead. The sound of the shared window goes on air with the microphone when the browser offers to share it, and "Mute the mic" leaves it on.
- Zaps: the chat of a live also shows its zaps.
- Viewers: the live event says how many players are watching, on this site, zap.stream, Amethyst or any other client. The studio shows the same number next to the clock, from a minute after going live.
- Language: French or English, the first of the two in the browser's language list, English when neither is there. The texts live in `web/src/i18n.ts`.

## How it works

```
streamer's browser --WHIP, /allowed, /thumbs, /ended, /viewers--> Caddy <--HLS, thumbnails, /naddr1...-- viewers
   |                                                              |  |
   |                                                              |  +--> MediaMTX
   |                                                              |          |  asks before each publish,
   |                                                              |          |  says when a stream stops,
   |                                                              |          v  says how many watch each live
   |                                                              +-----> auth service
   |                                                                         |
   |                                                                         |  kind 30311 ended, for a page that is gone
   |                                                                         v
   +----------------------- kind 30311, kind 1311 -----------------------> relays
```

- Publishing: each live gets the path `live/<pubkey>/<d>`. The browser signs a NIP-98 event (kind 27235) for the WHIP URL and sends it as `Authorization: Bearer <base64>`. MediaMTX asks the auth service, which accepts a publish only if the token is valid, less than 10 minutes old (the page dates it before a remote signer asks for your approval), made for that exact URL, signed by the pubkey in the path, and that pubkey is on the allowlist. Anyone can read over HLS. Reads over WHEP are refused: nothing links to them, and each would cost the server a WebRTC session.
- Allowlist: the auth service reads the `pubkeys.txt` of [nostr-allowlist](https://github.com/nogringo/nostr-allowlist), keys reviewed one by one, then reads it again every 10 minutes, and keeps the last list it could read. Until a first read works, it refuses every publish and tries again every minute. Keys in `EXTRA_KEYS`, such as test keys, may stream too, whatever the list says. The page asks `GET /allowed/<pubkey>` before asking for the camera.
- Codecs: video leaves the browser as H.264 (forced in the SDP offer, since HLS has no VP8) and audio as Opus. MediaMTX remuxes them, without transcoding, into Low-Latency HLS: viewers are about one second behind. Switching windows keeps the same WebRTC connection, so the live keeps its path and its event. The microphone and the window's sound are mixed with Web Audio into one stereo track, which stays the same when the window changes. The waiting screen is a canvas the size of the last frame, at one frame a second, the rate a hidden tab allows its timers.
- Picture size: MediaMTX describes the picture to the players once, when the live starts. If its size changes later, Safari and Apple's player lose the picture for good, for the viewers who join afterwards too, and Chrome stretches it. The page thus draws each frame inside a picture of a fixed size, with black bands around it: 1920x1080 for a screen, the size of the first frame for a camera. A window can then be resized, or switched for another one, and a phone can turn.
- Apple's player (Safari on iPhones without `ManagedMediaSource`, native iOS apps): it refuses MediaMTX's playlists, which name the audio codec `opus` where it wants `Opus`, and [stops for good](https://github.com/bluenviron/mediamtx/issues/6237) when the duration of the low-latency parts changes, which happens all the time with a shared screen. It sends an `X-Playback-Session-Id` header with each request, so Caddy hands its playlists to the auth service, which reads them from MediaMTX, fixes the codec name and leaves only the full segments, from the second one on: the first may hold [an empty piece of sound](https://github.com/bluenviron/gohlslib/issues/438) that the player refuses too. It plays 5 to 10 seconds behind, and the other players keep the low latency.
- Live event: the kind 30311 event is published once the HLS playlist answers, then again every 10 minutes (NIP-53 lets clients treat a live with no update for an hour as ended), on each title change, when its number of viewers changes, and with `status` `ended` when the live stops. Closing the tab sends the ended event on a best effort basis: a local key signs it on the spot, and for an extension or a remote signer, which cannot answer while the tab closes, the page keeps one signed ahead, renewed with each update.
- Lives whose page is gone: with each update, the page also sends that ended event, signed ahead, to `PUT /ended/live/<pubkey>/<d>`. The auth service keeps the newest one if it ends that very live and comes from its owner. When the stream stops, MediaMTX's `runOnUnavailable` hook tells the auth service, which publishes the event to the relays of its `relays` tag. A live whose tab crashed, or whose phone went to sleep, thus ends about 30 seconds later instead of after NIP-53's hour, with the time of its last update as `ends`.
- Viewers: MediaMTX gives each HLS player a session of its own, which closes after 30 seconds without a request, whichever client plays the stream. Once a minute, the page asks `GET /viewers/live/<pubkey>/<d>`, and the auth service counts the sessions of that path through MediaMTX's control API. When the number changes, the page publishes the live event again with it in `current_participants`, a tag it leaves out of an ended event. The API is not public: Caddy does not route it, and MediaMTX asks the auth service about each call, which accepts only a password it draws at random when it starts.
- Zaps: the chat shows a zap receipt (kind 9735) of the live only once checked as NIP-57 asks: signed by the `nostrPubkey` of the host's LNURL server, found from the `lud16` or `lud06` of their profile, and for the amount the zap request asked.
- Thumbnail: when the live starts and with each 10 minute update, the page sends a 640 pixel wide JPEG frame of its video to `PUT /thumbs/live/<pubkey>/<d>.jpg`, with a NIP-98 token for that URL, and puts its URL in the event's `image` tag, so that lists of lives show it. The auth service keeps the last frame of each live in memory, for a day and 200 lives at most.
- Link previews: chat apps and social networks fetch a shared link without running the page, and never see what follows a `#`. The link of a live is thus `/naddr1...`, where the auth service answers with a small page that holds the live's title and thumbnail in Open Graph tags, taken from the ended event it keeps, and sends browsers on to `/#naddr1...`. The site then puts `/naddr1...` back in the address bar, so that copying it works too. Links with a `#` still open the live, with the site's generic preview.

## Layout

- `web/`: the site. Vite and TypeScript, with nostr-tools, hls.js and uqr (for the QR code), no framework.
- `server/`: a Docker Compose setup with MediaMTX, the auth service (`server/auth`) and Caddy, which serves the site and the streams on one domain over HTTPS. Caddy's image builds the site (`web/Dockerfile`). MediaMTX's image adds curl to the official one, which has no tool for the hook that ends lives (`server/mediamtx/Dockerfile`).

## Run it locally

You need Node 24 and the [MediaMTX binary](https://github.com/bluenviron/mediamtx/releases), version 1.23.0, the one the Docker image uses: `server/mediamtx.yml` is written for it.

```sh
# Auth service, on port 8080
cd server/auth && npm install && npm start

# MediaMTX, using the local auth service and the machine's own IPs
AUTH_SERVICE=http://127.0.0.1:8080 MTX_AUTHHTTPADDRESS=http://127.0.0.1:8080/auth MTX_WEBRTCIPSFROMINTERFACES=yes mediamtx server/mediamtx.yml

# The site, on port 5173 (Vite proxies /live to MediaMTX, /allowed, /thumbs, /ended, /viewers and /naddr1... to the auth service)
cd web && npm install && npm run dev
```

The Vite server sends every playlist straight from MediaMTX, so Apple's player cannot play a local live.

To stream locally with keys that are not on nostr-allowlist, start the auth service with them in `EXTRA_KEYS`, hex or npub, separated by commas: `EXTRA_KEYS=npub1... npm start`. To replace the list instead, write hex pubkeys in a file, one per line, and start it with `ALLOWLIST=keys.txt npm start`: it reads the file again every 10 minutes, or when it restarts. The quickest key to add is the browser's anonymous one: its hex pubkey is in the `/allowed/<pubkey>` request the page sends on load (in the browser's network tab), and with it on the list, the lamp goes live without the login dialog.

Without `VITE_RELAYS`, a local live is announced on the public relays with a `localhost` stream URL that nobody else can open. Set `VITE_RELAYS` to a local relay to keep tests to yourself.

The auth service and the site have unit tests: `cd server/auth && npm test`, `cd web && npm test`.

## Deploy

On a machine with Docker, a domain that points at it, and ports 80, 443 and 8189 (UDP and TCP) open:

```sh
cd server && cp .env.example .env   # then set DOMAIN and PUBLIC_IP
docker compose up -d --build
```

Caddy serves the site, built into its image, and sends `/live/...` to MediaMTX (WHIP to port 8889, HLS to port 8888, except the playlists for Apple's player), `/allowed/...`, `/thumbs/...`, `/ended/...`, `/viewers/...` and `/naddr1...` to the auth service. The site keeps keys in `localStorage`, so Caddy also sends a `Content-Security-Policy` that lets it run only its own scripts. After an update of the code, `docker compose up -d --build` builds the images again. To host the site somewhere else as static files, build it with `VITE_MEDIA_URL` set to the media server's origin, such as `https://media.example.com`: links to lives then keep the `#`, and have no preview of their own. The media server cannot sit under a path: the auth service checks the path of each NIP-98 token from the root, and MediaMTX answers WHIP with a session URL from the root too, so the build stops on a `VITE_MEDIA_URL` that has a path.

### Behind an existing reverse proxy

When another proxy already holds ports 80 and 443, let it handle HTTPS and keep this stack's Caddy on plain HTTP. In `server/.env`, set `DOMAIN=:80` and `TRUSTED_PROXIES=private_ranges`, so that the auth service sees the streamer's IP instead of the other proxy's. Then publish Caddy on a private port with a `server/compose.override.yml` (git ignores it):

```yaml
services:
  caddy:
    ports: !override
      - "127.0.0.1:8790:80"
```

then send the whole domain to that port from the other proxy, for example in Caddy:

```
onair.example.com {
	reverse_proxy 127.0.0.1:8790
}
```

Trusting `private_ranges` is safe only because Caddy's port is not public: anyone who can reach it directly can claim any IP in `X-Forwarded-For`. MediaMTX still needs port 8189 (UDP and TCP) open on the public IP.

## Configuration

| Set in | Variable | Default |
| --- | --- | --- |
| `web/.env` | `VITE_MEDIA_URL` | the site's own origin (an origin, with no path) |
| `web/.env` | `VITE_RELAYS` | `wss://relay.primal.net`, `wss://relay.damus.io`, `wss://relay.ditto.pub`, `wss://relay.snort.social` |
| `server/.env` | `VITE_RELAYS` | the same, for the site that Caddy's image builds |
| `server/.env` | `DOMAIN` | required |
| `server/.env` | `PUBLIC_IP` | required, announced to browsers for WebRTC |
| `server/.env` | `TRUSTED_PROXIES` | empty: Caddy trusts no `X-Forwarded-For` (set it behind another proxy) |
| `server/.env` | `ALLOWLIST` | `https://raw.githubusercontent.com/nogringo/nostr-allowlist/main/pubkeys.txt` (a URL, or a file path when the auth service runs outside Docker) |
| `server/.env` | `EXTRA_KEYS` | empty: keys that may stream on top of the allowlist, hex or npub, separated by commas |
| the auth service's environment, outside Docker | `PORT` | `8080` |
| the auth service's environment, outside Docker | `MEDIAMTX_API` | `http://127.0.0.1:9997`, MediaMTX's control API |
| the auth service's environment, outside Docker | `MEDIAMTX_HLS` | `http://127.0.0.1:8888`, MediaMTX's HLS server |
| the Vite dev server's environment | `MEDIAMTX_HOST` | `127.0.0.1`, the host where it finds MediaMTX (ports 8888 and 8889) |
| the Vite dev server's environment | `AUTH_SERVICE` | `http://127.0.0.1:8080`, where it finds the auth service |

With another `PORT` locally, change the port in the MediaMTX command and in the dev server's `AUTH_SERVICE` too.

With a list of your own, also change `ALLOWLIST_PAGE` in `web/src/config.ts`: it is the page the site links to when a key is not on the list. The same file holds `CONNECT_RELAYS`, the relays where a signer app answers a `nostrconnect://` code.

## Limits

- Only keys on the allowlist can stream. A key taken off the list keeps a live it already started, until that live ends.
- Few phone browsers have a NIP-07 extension: on a phone, streaming goes through a NIP-46 signer app, or a pasted `nsec`.
- Nothing is recorded: MediaMTX only relays the stream.
- Thumbnails and ended events live in the auth service's memory, so a restart loses them. A live gets them back with its next update, up to 10 minutes later. If its page disappears before then, nothing ends it, and it stays listed for up to an hour.
- The preview of a link has the live's title and thumbnail only while the live is on. Once it ends, a link nobody shared before gets a generic one.
- The sound of a shared window depends on the browser and the system. When they offer none, or the streamer does not tick it in the browser's dialog, only the microphone goes on air.
- The fixed picture size needs `MediaStreamTrackGenerator`, which only Chrome and the browsers built on it have. For a live streamed from Firefox or Safari, a window that changes size, or a phone that turns, still costs the viewers on Safari their picture.
- Without headphones, the microphone may pick up the game from the speakers, on top of its shared sound.
- Audio stays Opus in the HLS output, since MediaMTX does not transcode. A player that cannot decode Opus in fMP4 would need a transcoded rendition. Apple's player can, on iOS 27 and macOS 27: older versions are not tested.
- The viewer count is a count of players: someone with two tabs counts twice, and a client that fetches the playlist once, to see whether the live is up, counts for about 30 seconds. The event follows it within a minute.
- The streamer must reach the server over WebRTC on port 8189. Viewers only need HTTPS.

## License

[MIT](LICENSE)
