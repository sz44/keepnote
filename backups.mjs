const prefix = 'snapshots/'
const filename = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9-]{36}\.json$/

export async function snapshot({DB, BACKUPS}) {
  const created = new Date().toISOString()
  const {results} = await DB.prepare('SELECT * FROM notes ORDER BY id').all()
  const notes = results.map(n => ({...n, pinned: Boolean(n.pinned)}))
  const id = created.replace(/[:.]/g, '-') + '-' + crypto.randomUUID() + '.json'
  const data = JSON.stringify({format:'keepnote-v1', created, notes})
  const sha256 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  await BACKUPS.put(prefix + id, data, {
    sha256, httpMetadata:{contentType:'application/json'}
  })
  return {id, count:notes.length}
}

export async function listSnapshots(bucket) {
  let cursor
  const backups = []
  do {
    const page = await bucket.list({prefix, cursor})
    for (const object of page.objects) {
      const id = object.key.slice(prefix.length)
      if (filename.test(id)) backups.push({id, created:object.uploaded})
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return backups.sort((a,b) => b.created - a.created)
}

export async function readSnapshot(bucket, id) {
  if (!filename.test(id)) return null
  const object = await bucket.get(prefix + id)
  if (!object) return null
  const bytes = await object.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const expected = new Uint8Array(object.checksums.sha256)
  if (expected.length !== 32 || !new Uint8Array(digest).every((byte,i) => byte === expected[i]))
    throw Error('Backup checksum mismatch')
  const data = JSON.parse(new TextDecoder().decode(bytes))
  if (data.format !== 'keepnote-v1' || !Array.isArray(data.notes))
    throw Error('Unsupported snapshot')
  return data
}
