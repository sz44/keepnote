import {snapshot, listSnapshots, readSnapshot} from './backups.mjs'
import {createRemoteJWKSet, jwtVerify} from 'jose'

let keys, cachedIssuer

async function accessEmail(token, issuer, audience) {
  if (cachedIssuer !== issuer) {
    keys = createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
    cachedIssuer = issuer
  }
  const {payload} = await jwtVerify(token, keys, {
    issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'email']
  })
  if (typeof payload.email === 'string') return payload.email.toLowerCase()
}

const json = (value, status = 200) => Response.json(value, {
  status, headers: {'Cache-Control': 'private, no-store'}
})
const error = (message, status) => json({error: message}, status)
const note = row => ({...row, pinned: Boolean(row.pinned)})
const timestamp = value => Number.isSafeInteger(value) && value >= 0

async function api(request, env, path) {
  const db = env.DB
  if (path === '/api/backups') {
    if (request.method === 'GET') return json({backups:await listSnapshots(env.BACKUPS)})
    if (request.method !== 'POST') return error('Method not allowed', 405)
    if (request.headers.get('content-type') !== 'application/json') return error('Expected JSON', 415)
    return json(await snapshot(env), 201)
  }
  if (path.startsWith('/api/backups/') && request.method === 'GET') {
    const data = await readSnapshot(env.BACKUPS, path.slice('/api/backups/'.length))
    return data ? json(data) : error('Backup not found', 404)
  }
  if (path === '/api/notes' && request.method === 'GET') {
    const since = new URL(request.url).searchParams.get('since')
    if (since !== null) {
      if (!/^\d+$/.test(since) || !timestamp(Number(since))) return error('Invalid cursor', 400)
      const limit = 16
      const {results} = await db.prepare(`
        SELECT c.seq, n.* FROM note_changes c JOIN notes n ON n.id = c.id
        WHERE c.seq > ? ORDER BY c.seq LIMIT ?
      `).bind(Number(since), limit + 1).all()
      const more = results.length > limit
      if (more) results.pop()
      const cursor = results.at(-1)?.seq ?? Number(since)
      return json({notes:results.map(({seq, ...row}) => note(row)), cursor, more})
    }
    const {results} = await db.prepare('SELECT * FROM notes ORDER BY id').all()
    return json({notes: results.map(note)})
  }
  const match = path.match(/^\/api\/notes\/([a-zA-Z0-9_-]{1,128})$/)
  if (!match) return error('Not found', 404)
  if (request.method !== 'PUT') return error('Method not allowed', 405)
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    return error('Expected JSON', 415)

  const n = await request.json().catch(() => null)
  if (!n || n.id !== match[1] || typeof n.title !== 'string' || typeof n.body !== 'string'
      || typeof n.pinned !== 'boolean' || !timestamp(n.created) || !timestamp(n.edited)
      || !(n.deletedAt === null || timestamp(n.deletedAt)) || !timestamp(n.version))
    return error('Invalid note', 400)
  if (new TextEncoder().encode(n.title + n.body).length > 1000000)
    return error('Note too large', 413)

  // Compare the last observed server revision in the write itself.
  const fields = [n.title, n.body, Number(n.pinned), n.edited, n.deletedAt, n.id]
  const statement = n.version === 0
    ? db.prepare('INSERT INTO notes (title,body,pinned,edited,deletedAt,id,created,version) VALUES (?,?,?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING RETURNING *')
        .bind(...fields, n.created)
    : db.prepare('UPDATE notes SET title=?,body=?,pinned=?,edited=?,deletedAt=?,version=version+1 WHERE id=? AND version=? RETURNING *')
        .bind(...fields, n.version)
  const saved = await statement.first()
  return saved ? json(note(saved)) : error('Version conflict', 409)
}

export async function handle(request, env, html, assets) {
  const {ACCESS_TEAM, ACCESS_AUD, OWNER_EMAIL} = env
  if (!ACCESS_TEAM || !/^[a-z0-9-]+$/.test(ACCESS_TEAM) || !ACCESS_AUD || !OWNER_EMAIL)
    return error('Access unconfigured', 503)
  const token = request.headers.get('Cf-Access-Jwt-Assertion')
  if (!token) return error('Unauthorized', 401)
  const issuer = 'https://' + ACCESS_TEAM + '.cloudflareaccess.com'
  const email = await accessEmail(token, issuer, ACCESS_AUD).catch(() => null)
  if (!email) return error('Unauthorized', 401)
  if (email !== OWNER_EMAIL.toLowerCase()) return error('Forbidden', 403)

  const {pathname, origin} = new URL(request.url)
  if (request.headers.has('Origin') && request.headers.get('Origin') !== origin)
    return error('Forbidden', 403)
  const asset = assets?.get(pathname)
  if (asset || pathname === '/' || pathname === '/index.html') {
    if (!['GET','HEAD'].includes(request.method)) return error('Method not allowed', 405)
    const [body, type] = asset ?? [html.replace('<html ', '<html data-sync '), 'text/html; charset=utf-8']
    return new Response(request.method === 'HEAD' ? null : body, {headers: {
      'X-Keepnote': 'shell',
      'Content-Type': type,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'self'; worker-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
    }})
  }
  return api(request, env, pathname).catch(() => error('Storage unavailable', 503))
}
