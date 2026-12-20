import {snapshot} from './backups.mjs'
import html from './index.html'
import {handle} from './server.mjs'

import manifest from './manifest.json'
import serviceWorker from './sw.js'
import smallIcon from './icon-192.png'
import largeIcon from './icon-512.png'

const assets = new Map([
  ['/manifest.webmanifest', [JSON.stringify(manifest), 'application/manifest+json']],
  ['/sw.js', [serviceWorker, 'text/javascript']],
  ['/icon-192.png', [smallIcon, 'image/png']],
  ['/icon-512.png', [largeIcon, 'image/png']]
])

export default {
  async scheduled(event, env) {
    await snapshot(env)
  },
  fetch(request, env) {
    return handle(request, env, html, assets)
  }
}
