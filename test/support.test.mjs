import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import manifest from '../package.json' with { type: 'json' }
import { createDebugTrace, traceData } from '../lib/debug-trace.js'
import { createVersionInfo } from '../lib/version-info.js'
import { registerSupportRoutes, wrapConnection } from '../lib/host-http.js'
import { profileDataFile, storageRoot } from '../lib/profile-store.js'
import { withStoreLock } from '../lib/store-lock.js'
const scratch = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mv-support-')); t.after(() => fs.rmSync(dir,{recursive:true,force:true})); return dir }

test('diagnostics are opt-in, bounded, independently redacted, persisted and removable', t => {
  const dir = scratch(t), journal = createDebugTrace({ dir, limit: 8 })
  journal.trace('model-info','resolve',{ model:'old' }); assert.deepEqual(fs.readdirSync(dir),[])
  const enabled = journal.setEnabled(true), key = enabled.epoch
  assert.equal(journal.append('invalid', []),false)
  const raw = { model:'demo/chat', provider:'relay', status:'received', fields:['input','reasoningEfforts'], credentials:'DO_NOT_STORE', inputBody:{ apiKey:'DO_NOT_STORE' }, prompt:'secret prose', url:'https://never.example', reasoningEffortMappings:{high:'secret-wire'} }
  assert.deepEqual(traceData(raw),{ model:'demo/chat', provider:'relay', status:'received', fields:['input','reasoningEfforts'] })
  assert.deepEqual(traceData({provider:'https://bad.invalid',model:'sk-secret-test',fields:['x/api','OK','sk-secret']}),{fields:['OK']})
  for (let i=0;i<18;i++) journal.trace('directory','resolve',raw)
  assert.equal(journal.append(key,[{module:'ui',step:'reply',data:raw}]),true)
  journal.trace.withRequest('00000000-0000-4000-8000-000000000001', () => journal.trace('catalog','resolved',{ accepted:true }))
  assert.equal(journal.snapshot({detail:true}).events.at(-1).data.requestId,'00000000-0000-4000-8000-000000000001')
  const stop=journal.setEnabled(false); assert.equal(stop.enabled,false); assert.equal(stop.count,8); assert.ok(stop.dropped>0)
  const text=fs.readFileSync(stop.file,'utf8'); assert.equal(text.trimEnd().split('\n').length,8)
  assert.ok(!/DO_NOT_STORE|never\.example|secret-wire|secret prose/.test(text));assert.match(text,/"origin":"client"/)
  assert.equal(journal.append(key,[]),false);const next=journal.setEnabled(true);assert.notEqual(next.epoch,key);assert.equal(journal.append(key,[]),false)
  journal.clear();assert.equal(fs.readFileSync(stop.file,'utf8'),'');journal.dispose();assert.equal(journal.setEnabled(true).enabled,false)
})

test('opening About only reads the local plugin version', async () => {
  let calls = 0
  const versions = createVersionInfo({ fetchImpl: () => { calls++ } })
  const snapshot = await versions.read()
  assert.equal(snapshot.current, manifest.version)
  assert.equal(snapshot.package, manifest.name)
  assert.equal(snapshot.source, 'local')
  assert.equal(snapshot.latest, null)
  assert.equal(calls, 0)
})

test('explicit checks read the public npm latest tag and compare SemVer', async () => {
  for (const [current, latest, comparison] of [
    ['2.0.2', '2.0.10', 'update-available'],
    ['2.0.2-rc.2', '2.0.2-rc.10', 'update-available'],
    ['2.0.2-rc.2', '2.0.2', 'update-available'],
    ['2.0.2+local', '2.0.2', 'up-to-date'],
    ['2.1.0-alpha', '2.0.10', 'local-newer'],
  ]) {
    const calls = []
    const versions = createVersionInfo({ current, fetchImpl: async (url, options) => {
      calls.push({ url, options })
      return Response.json({ latest, next: '9.0.0' })
    } })
    assert.deepEqual(await versions.read({ check: true }), { current, package: manifest.name, source: 'npm', latest, comparison, error: null })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://registry.npmjs.org/-/package/dsh-the-model-list/dist-tags')
    assert.equal(calls[0].options.credentials, 'omit')
    assert.equal(calls[0].options.redirect, 'error')
  }
})

test('version lookup rejects invalid metadata, limits time and shares concurrent checks', async () => {
  const responses = [() => new Response(null, { status: 503 }), () => Response.json({ next: '9.0.0' }),
    () => Response.json({ latest: '2.0.2-rc.02' }), () => new Response('not json'),
    () => new Response(' '.repeat(16 * 1024 + 1)), () => Response.json({ latest: '9.0.0' })]
  const versions = createVersionInfo({ fetchImpl: () => responses.shift()() })
  for (const error of ['unavailable', 'invalid-version', 'invalid-version', 'unavailable', 'unavailable', null]) {
    const status = await versions.read({ check: true })
    assert.equal(status.error, error)
    assert.equal(status.latest, error === null ? '9.0.0' : null)
  }

  let calls = 0, signal
  const stalled = createVersionInfo({ timeoutMs: 20, fetchImpl: (_, options) => {
    calls++
    signal = options.signal
    return new Promise(() => {})
  } })
  const first = stalled.read({ check: true }), second = stalled.read({ check: true })
  assert.equal((await stalled.read()).source, 'local')
  assert.deepEqual((await Promise.all([first, second])).map(status => status.error), ['timeout', 'timeout'])
  assert.equal(calls, 1)
  assert.equal(signal.aborted, true)
  stalled.dispose()
})

test('support routes accept a direct switch action and GET does not dispatch',async t=>{
  const routes=new Map(), received=[];const journal=createDebugTrace({dir:scratch(t)});t.after(()=>journal.dispose())
  const connection={fetch:{register:r=>{routes.set(r.path.split('/').at(-1),r);return ()=>{}}}}
  const bulk={inspect:()=>({enabled:false,rows:[],counts:{}}),enable:(...args)=>{received.push(args);return {enabled:true}},disable:()=>({enabled:false})}
  registerSupportRoutes({effect:f=>f()},{connection:wrapConnection(connection,journal.trace),diagnostics:journal,versions:createVersionInfo(),bulk})
  const req=(key,body)=>{const route=routes.get(key);const request=new Request('http://local/'+key,body?{method:'POST',body:JSON.stringify(body)}:{});
    // Mirrors dsh-client-connection 0.2.2-rc.5's node:http bridge: streaming routes
    // construct a ReadableStream body, which is invalid for GET/HEAD; buffered routes
    // construct an ordinary empty request. This is the HTTP 400 regression fixture.
    if(route.requestBody==='streaming' && ['GET','HEAD'].includes(request.method)) return Promise.resolve(new Response(null,{status:400}));
    return route.fetch(request)}
  assert.equal((await req('diagnostics',{action:'toggle',enabled:'false'})).status,400)
  const key=(await (await req('diagnostics',{action:'toggle',enabled:true})).json()).value.epoch
  assert.equal((await req('diagnostics',{action:'append',epoch:key,events:[]})).status,200)
  assert.equal((await (await req('bulk-efforts')).json()).value.enabled,false)
  assert.equal((await req('bulk-efforts',{action:'preview'})).status,400)
  assert.equal((await req('bulk-efforts',{action:'enable',ticket:'stale'})).status,400)
  assert.deepEqual(received,[]);const accepted=await req('bulk-efforts',{action:'enable'});assert.equal(accepted.status,200);assert.ok(accepted.headers.get('x-mv-request-id'));assert.deepEqual(received,[[]])
  const before=journal.snapshot().count;await req('diagnostics');assert.equal(journal.snapshot().count,before)
  const stopped = (await (await req('diagnostics',{action:'toggle',enabled:false,detail:true})).json()).value
  assert.equal(stopped.enabled,false);assert.ok(stopped.events.some(e=>e.step==='recording.off'));assert.ok(stopped.events.some(e=>e.step==='response.sent'))
})

test('version route dispatches only an explicit check=1', async () => {
  const routes = new Map(), checks = []
  const versions = createVersionInfo({ fetchImpl: async url => {
    checks.push(url)
    return Response.json({ latest: manifest.version })
  } })
  const connection = { fetch: { register: route => routes.set(route.path, route) } }
  registerSupportRoutes({ effect: register => register() }, { connection, versions })
  const route = routes.get('/api/dsh-the-model-list/version')
  const get = async query => (await (await route.fetch(new Request(`http://local${route.path}${query}`))).json()).value
  assert.equal((await get('')).latest, null)
  assert.equal((await get('?check=0')).latest, null)
  assert.deepEqual(checks, [])
  assert.equal((await get('?check=1')).comparison, 'up-to-date')
  assert.equal(checks.length, 1)
})

test('profile migration creates independent copies, never overwrites legacy; lock covers the read/merge/write', t=>{
  const root=scratch(t), home=path.join(root,'home');const previous=process.env.DSH_HOME;process.env.DSH_HOME=home
  try {
    const options={home,profile:path.join(root,'profile-A')};const b={home,profile:path.join(root,'profile-B')};const src=storageRoot(home,options.profile).legacy
    fs.mkdirSync(src,{recursive:true});fs.writeFileSync(path.join(src,'hidden.json'),'["old-model"]')
    const aFile=profileDataFile('hidden.json',options), bFile=profileDataFile('hidden.json',b);assert.notEqual(aFile,bFile)
    assert.equal(fs.readFileSync(aFile,'utf8'),'["old-model"]');fs.writeFileSync(aFile,'[]');assert.equal(fs.readFileSync(bFile,'utf8'),'["old-model"]');assert.equal(fs.readFileSync(path.join(src,'hidden.json'),'utf8'),'["old-model"]')
    assert.equal(profileDataFile('hidden.json',options),aFile);assert.equal(fs.readFileSync(aFile,'utf8'),'[]');assert.throws(()=>profileDataFile('../secrets',options))
    withStoreLock(aFile,()=>assert.throws(()=>withStoreLock(aFile,()=>{}),{code:'STORE_BUSY'}));assert.doesNotThrow(()=>withStoreLock(aFile,()=>{}))
  } finally {process.env.DSH_HOME=previous}
})
