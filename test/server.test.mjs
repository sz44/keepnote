import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {generateKeyPair, exportJWK, SignJWT} from 'jose'
import {getPlatformProxy} from 'wrangler'
import {snapshot,readSnapshot,listSnapshots} from '../backups.mjs'
import {handle} from '../server.mjs'

test('owner-only app and versioned D1 notes', async t => {
  const proxy = await getPlatformProxy({configPath:'wrangler.example.toml', persist:false})
  t.after(() => proxy.dispose())
  const env = {...proxy.env, ACCESS_TEAM:'test', ACCESS_AUD:'notes', OWNER_EMAIL:'owner@example.com'}
  await env.DB.prepare(await readFile('migrations/0001_notes.sql','utf8')).run()
  const {privateKey, publicKey} = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  t.mock.method(globalThis,'fetch', async url => {
    assert.equal(String(url),'https://test.cloudflareaccess.com/cdn-cgi/access/certs')
    return Response.json({keys:[{...jwk,kid:'test'}]})
  })
  const sign = (changes={}) => new SignJWT({
    iss:'https://test.cloudflareaccess.com', aud:['notes'], email:env.OWNER_EMAIL,
    exp:Math.floor(Date.now()/1000)+300, ...changes
  }).setProtectedHeader({alg:'RS256',kid:'test'}).sign(privateKey)
  const valid = await sign()
  function request(path, token=valid, body, method=body?'PUT':'GET') {
    return handle(new Request('https://notes.example.com'+path,{
      headers:{'Cf-Access-Jwt-Assertion':token,'Content-Type':'application/json'},
      method,body:JSON.stringify(body)
    }),env,'app')
  }
  const list='/api/notes', path=list+'/a'
  for (const token of ['', 'invalid', await sign({exp:1}), await sign({aud:'other'}),
    await sign({iss:'other'}), valid.slice(0,-8)+'AAAAAAAA']) {
    assert.equal((await request('/',token)).status,401)
    assert.equal((await request(list,token)).status,401)
    assert.equal((await request(path,token,{})).status,401)
  }
  const other=await sign({email:'other@example.com'})
  assert.equal((await request('/',other)).status,403)
  assert.equal((await request(path,other,{})).status,403)
  assert.equal(await (await request('/')).text(),'app')
  const put = n => request(path,valid,n)
  const n={id:'a',title:'',body:'Kyoto',pinned:true,created:1,edited:2,deletedAt:null,version:0}
  assert.equal((await put({...n,pinned:1})).status,400)
  assert.deepEqual(await (await put(n)).json(),{...n,version:1})
  assert.equal((await put(n)).status,409)
  const snapshots='/api/backups'
  assert.equal((await request(snapshots,other)).status,403)
  assert.equal((await request(snapshots,'',{},'POST')).status,401)
  assert.equal((await request(snapshots,valid,{},'POST')).status,201)
  const {backups}=await (await request(snapshots)).json()
  assert.equal(backups.length,1)
  const url=snapshots+'/'+backups[0].id
  assert.equal((await request(url,other)).status,403)
  assert.equal((await request(snapshots+'/bad')).status,404)
  const deleted={...n,version:1,deletedAt:3}
  assert.deepEqual(await (await put(deleted)).json(),{...deleted,version:2})
  assert.equal((await put({...n,version:1})).status,409)
  assert.deepEqual(await (await request(list)).json(),{notes:[{...deleted,version:2}]})
  const original=await (await request(url)).json()
  assert.deepEqual(original.notes,[{...n,version:1}])
  const second=await snapshot(env)
  assert.equal((await listSnapshots(env.BACKUPS)).length,2)
  assert.deepEqual((await readSnapshot(env.BACKUPS,second.id)).notes,[{...deleted,version:2}])
  await env.BACKUPS.put('snapshots/'+second.id,'{}')
  await assert.rejects(readSnapshot(env.BACKUPS,second.id),/checksum/)
  assert.equal((await put({...n,version:2})).status,200)
})
