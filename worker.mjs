import {snapshot} from './backups.mjs'
import html from './index.html'
import {handle} from './server.mjs'

export default {
  async scheduled(event, env) {
    await snapshot(env)
  },
  fetch(request, env) {
    return handle(request, env, html)
  }
}
