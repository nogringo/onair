import * as nip19 from 'nostr-tools/nip19'

// The path of the live an naddr names, undefined when it names something else.
export function livePathOf(naddr) {
  try {
    const { type, data } = nip19.decode(naddr)
    return type === 'naddr' && data.kind === 30311 ? `live/${data.pubkey}/${data.identifier}` : undefined
  } catch {
    return undefined
  }
}

// What link previews read about a live, `event` being its kind 30311 event if it is on. Browsers go on to the site.
export function previewPage(naddr, event) {
  const tag = (name) => event?.tags.find((t) => t[0] === name)?.[1]
  const title = escape(tag('title') || 'On Air')
  const description = event
    ? 'Live now on Nostr. Watch and chat from your browser.'
    : 'A live stream on Nostr, to watch from your browser.'
  const image = /^https?:\/\//.test(tag('image') ?? '') ? escape(tag('image')) : undefined

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <meta name="theme-color" content="#cdc6d8" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="On Air" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />${
      image ? `\n    <meta property="og:image" content="${image}" />` : ''
    }
    <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
    <meta http-equiv="refresh" content="0; url=/#${naddr}" />
  </head>
  <body></body>
</html>
`
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (text) => text.replace(/[&<>"']/g, (character) => ENTITIES[character])
