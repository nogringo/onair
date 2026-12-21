import '@fontsource-variable/big-shoulders/opsz.css'
import '@fontsource-variable/schibsted-grotesk/wght.css'
import './style.css'
import { mountHome } from './home'
import { restoreSigner } from './signer'
import { $ } from './ui'
import { mountWatch } from './watch'

const app = $(document, '#app')
let unmount = () => {}

function route() {
  unmount()
  const code = decodeURIComponent(location.hash.slice(1)).replace(/^nostr:/, '')
  unmount = code.startsWith('naddr1') ? mountWatch(app, code) : mountHome(app)
}

window.addEventListener('hashchange', route)
restoreSigner().finally(route)
