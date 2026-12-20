import {applyMigration} from './migrate.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {generateKeyPair, exportJWK, SignJWT} from 'jose'
import {getPlatformProxy} from 'wrangler'
import {chromium} from 'playwright-core'
import {handle} from '../server.mjs'

test('two browsers sync through local D1', {skip:!process.env.CHROME_PATH,timeout:45000}, async t => {
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH, chromiumSandbox:true})
  t.after(()=>browser.close())
  const proxy=await getPlatformProxy({configPath:'wrangler.example.toml',persist:false})
  t.after(()=>proxy.dispose())
  const html=await readFile('index.html','utf8')
  const env={...proxy.env,ACCESS_TEAM:'test',ACCESS_AUD:'notes',OWNER_EMAIL:'owner@example.com'}
  await applyMigration(env.DB,'0001_notes')
  await applyMigration(env.DB,'0002_note_changes')
  const {privateKey,publicKey}=await generateKeyPair('RS256')
  const jwk=await exportJWK(publicKey)
  t.mock.method(globalThis,'fetch',async()=>Response.json({keys:[{...jwk,kid:'test'}]}))
  const token=await new SignJWT({iss:'https://test.cloudflareaccess.com',aud:['notes'],email:env.OWNER_EMAIL})
    .setExpirationTime('1h').setProtectedHeader({alg:'RS256',kid:'test'}).sign(privateKey)
  const url='https://notes.example.com/'
  let drop=false, expired=false, hold, interrupt=false
  const downloads=[]
  async function device(legacy=false){
    const page=await browser.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>console.error(e))
    await page.route('**/*', async route=>{
      const req=route.request()
      if(req.url()===url+'blank')return route.fulfill({contentType:'text/html',body:'<html></html>'})
      const response=await handle(new Request(req.url(),{
        method:req.method(),headers:{...req.headers(),'Cf-Access-Jwt-Assertion':expired?'':token},
        body:req.postData()
      }),env,html)
      if(req.method()==='GET' && req.url().startsWith(url+'api/notes')){
        const since=new URL(req.url()).searchParams.get('since')
        assert.notEqual(since,null)
        if(interrupt&&downloads.length===1){
          interrupt=false
          return route.abort()
        }
        if(response.ok)downloads.push({since:Number(since),...await response.clone().json()})
      }
      if(hold && req.method()==='PUT'){
        const gate=hold
        hold=null
        gate.started.resolve()
        await gate.release.promise
      }
      if(drop && req.method()==='PUT'){drop=false;return route.abort()}
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
    })
    if(legacy){
      await page.goto(url+'blank')
      await page.evaluate(()=>new Promise((resolve,reject)=>{
        const req=indexedDB.open('keepnote',1)
        req.onupgradeneeded=()=>{
          const note={id:'legacy',title:'Existing',body:'previous',pinned:true,edited:1,created:1,version:7,deletedAt:null}
          req.result.createObjectStore('notes',{keyPath:'id'}).put(note)
          req.result.createObjectStore('outbox',{keyPath:'id'}).put({id:note.id,version:7})
        }
        req.onsuccess=()=>{req.result.close();resolve()}
        req.onerror=()=>reject(req.error)
      }))
    }
    await page.goto(url)
    await synced(page)
    return page
  }
  const synced=p=>p.waitForFunction(()=>document.querySelector('#cloud').textContent==='Synced')
  async function sync(p){
    await p.evaluate(()=>scheduleSync(0))
    await synced(p)
  }
  async function edit(p,text){
    await p.fill('#body',text)
    await p.waitForFunction(()=>document.querySelector('#status').textContent==='Saved locally')
  }
  const a=await device()
  await a.click('#new')
  await edit(a,'original')
  await a.click('#pin')
  await synced(a)
  const b=await device()
  assert.equal(await b.inputValue('#body'),'original')
  assert.equal(await b.getAttribute('#pin','aria-pressed'),'true')
  await b.context().setOffline(true)
  await edit(b,'offline')
  await b.reload()
  await b.waitForFunction(()=>document.querySelector('#body').value==='offline')
  await edit(a,'online')
  await synced(a)
  await b.context().setOffline(false)
  await synced(b)
  await sync(a)
  const contents=p=>p.evaluate(()=>notes.map(n=>n.body).sort())
  assert.deepEqual(await contents(a),['offline','online'])
  assert.deepEqual(await contents(b),['offline','online'])
  assert.equal(await b.inputValue('#body'),'online')
  await b.click('#remove')
  await synced(b)
  await sync(a)
  assert.deepEqual(await contents(a),['offline'])
  await b.click('#undo')
  await synced(b)
  await sync(a)
  assert.deepEqual(await contents(a),['offline','online'])
  drop=true
  await edit(b,'lost response')
  await b.getByText('Retry sync',{exact:true}).waitFor()
  await edit(b,'newer')
  await synced(b)
  await sync(a)
  assert.deepEqual(await contents(a),['newer','offline'])
  expired=true
  await edit(b,'queued')
  await b.getByText('Sign in again',{exact:true}).waitFor()
  expired=false
  await sync(b)
  await sync(a)
  assert.deepEqual(await contents(a),['offline','queued'])

  const gate=hold={started:Promise.withResolvers(),release:Promise.withResolvers()}
  await edit(b,'first upload')
  await gate.started.promise
  await edit(b,'during upload')
  gate.release.resolve()
  await synced(b)
  await sync(a)
  assert.deepEqual(await contents(a),['during upload','offline'])

  await b.context().setOffline(true)
  await edit(b,'kept despite deletion')
  await a.evaluate(()=>openNote(notes.find(n=>n.body==='during upload')))
  await a.click('#remove')
  await synced(a)
  await b.context().setOffline(false)
  await synced(b)
  await sync(a)
  assert.deepEqual(await contents(a),['kept despite deletion','offline'])
  const c=await device(true)
  await sync(a)
  assert.deepEqual(await contents(a),['kept despite deletion','offline','previous'])
  assert.equal(await c.evaluate(()=>notes.find(n=>n.id==='legacy').version),7)

  await c.click('#openBackups')
  await c.click('#backupNow')
  await c.getByText('Backup saved and verified.').waitFor()
  await c.click('#closeBackups')
  await c.evaluate(()=>openNote(notes.find(n=>n.id==='legacy')))
  await c.click('#remove')
  await synced(c)
  await c.click('#openBackups')
  await c.selectOption('#snapshotNote','legacy')
  assert.equal(await c.textContent('#preview'),'previous')
  c.on('dialog',d=>d.accept())
  await c.click('#restoreOne')
  await c.locator('#backups').waitFor({state:'hidden'})
  await synced(c)
  await sync(a)
  const restored=await a.evaluate(()=>notes.find(n=>n.body==='previous'))
  assert.ok(restored.pinned)
  assert.equal(restored.title,'Existing')
  assert.equal(restored.created,1)
  assert.notEqual(restored.id,'legacy')
  await c.click('#openBackups')
  await c.click('#restoreAll')
  await c.locator('#backups').waitFor({state:'hidden'})
  await synced(c)
  await sync(a)
  assert.equal((await contents(a)).length,6)

  // Interrupt a multi-page pull. Reopening must resume after the committed page.
  await sync(a)
  await env.DB.batch(Array.from({length:35},(_,i)=>env.DB.prepare(
    "INSERT INTO notes VALUES (?, '', 'sample', 0, 1, 1, NULL, 1)"
  ).bind('bulk'+i)))
  downloads.length=0
  interrupt=true
  await a.evaluate(()=>scheduleSync(0))
  await a.getByText('Retry sync',{exact:true}).waitFor()
  assert.equal(downloads[0].notes.length,16)
  await a.reload()
  await synced(a)
  assert.equal(downloads[1].since,downloads[0].cursor)
  assert.equal((await contents(a)).length,41)
  await sync(a)
  assert.deepEqual(downloads.at(-1).notes,[])
  const last=downloads.at(-1).cursor
  await a.reload()
  await synced(a)
  assert.equal(downloads.at(-1).since,last)
  assert.deepEqual(downloads.at(-1).notes,[])
  await env.DB.prepare("UPDATE notes SET pinned=1,version=version+1 WHERE id='bulk1'").run()
  await sync(a)
  assert.deepEqual(downloads.at(-1).notes.map(n=>n.id),['bulk1'])
  assert.ok(await a.evaluate(()=>notes.find(n=>n.id==='bulk1').pinned))

  // A page arriving during the autosave debounce must be replayed.
  await env.DB.prepare("UPDATE notes SET body='remote',version=version+1 WHERE id='bulk1'").run()
  const beforeEdit=downloads.at(-1).cursor
  await a.evaluate(async()=>{
    openNote(notes.find(n=>n.id==='bulk1'))
    body.value='still typing'
    edit()
    clearTimeout(saveTimer)
    await pullChanges()
    flush()
  })
  await synced(a)
  assert.equal(downloads.at(-1).since,beforeEdit)
  assert.ok((await contents(a)).includes('still typing'))
  assert.ok((await contents(a)).includes('remote'))
})
