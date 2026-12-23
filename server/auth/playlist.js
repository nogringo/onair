const LOW_LATENCY = /^#EXT-X-(?:SERVER-CONTROL|PART-INF|PART|PRELOAD-HINT):.*\n/gm

// A live starts with 7 gaps, numbered from 0, then segment 7. When the sound comes after the picture, that segment
// holds an empty audio fragment, which Apple's player refuses: https://github.com/bluenviron/gohlslib/issues/438.
const START = /^#EXT-X-GAP\n#EXTINF:.*\n.*\n|^(?:#EXT-X-PROGRAM-DATE-TIME:.*\n)?#EXTINF:.*\n\w+_seg7\.mp4.*\n/gm

// Apple's player also refuses the codec name "opus", and stops for good when the duration of the parts changes:
// https://github.com/bluenviron/mediamtx/issues/6237. It plays the full segments well.
export function forApple(playlist) {
  const segments = playlist.replace(LOW_LATENCY, '')
  const dropped = segments.match(START)?.length ?? 0
  return segments
    .replace(START, '')
    .replace(/^(#EXT-X-MEDIA-SEQUENCE:)(\d+)/m, (_, tag, first) => tag + (Number(first) + dropped))
    .replace(/CODECS="[^"]*"/g, (codecs) => codecs.replace(/\bopus\b/, 'Opus'))
}

// Apple's player refuses a playlist with no segment too. MediaMTX answers this one once segment 9 begins, so with
// segment 8 whole.
export function waitingPath(path, playlist) {
  if (!playlist.includes('#EXT-X-TARGETDURATION:') || playlist.includes('#EXTINF:')) return undefined
  return `${path}${path.includes('?') ? '&' : '?'}_HLS_msn=9`
}

// MediaMTX tells its players apart by cookie or by query, and logs their IP.
const FORWARDED = ['cookie', 'user-agent', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host']

// `hls` is the origin of MediaMTX's HLS server.
export function playlistFetcher(hls) {
  return (path, headers) =>
    fetch(`${hls}${path}`, {
      headers: Object.fromEntries(FORWARDED.filter((name) => headers[name]).map((name) => [name, headers[name]])),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
}
