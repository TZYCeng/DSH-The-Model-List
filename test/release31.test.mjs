import test from 'node:test'
import assert from 'node:assert/strict'
import { createCatalog, createVisibility, createBulkEffortsApi } from '../client-src/catalog-store.mjs'
import { hiddenIndex, editHiddenRoutes } from '../client-src/visibility-codec.mjs'
import { readOurFreeModelRoutes } from '../lib/provider-identity.js'
import { createCapabilityVerifier } from '../lib/check-catalog.js'
import { PUBLIC_SOURCES } from '../lib/public-catalog.js'
import { registerSupportRoutes } from '../lib/host-http.js'

const answer = value => Response.json({ok:true, value})
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

test('default-hidden media kinds have exact persistent opt-ins, even with slashes', () => {
  const routes = ['gpt-image-1','veo-3.1','bge-m3','whisper-1','vendor/tts-2'].map(model => ({provider:'r',model}))
  routes.push({provider:'r',model:'opaque',kind:'video'})
  const empty=hiddenIndex([])
  for (const {provider,model,kind} of routes) assert.equal(empty.hasRoute(provider,model,kind),true)
  assert.equal(empty.hasRoute('r','gpt-5'),false)
  const shown=editHiddenRoutes([],routes,true)
  const visible=hiddenIndex(shown)
  for(const {provider,model,kind} of routes) assert.equal(visible.hasRoute(provider,model,kind),false)
  assert.equal(visible.hasRoute('other','gpt-image-1'),true)
  const again=editHiddenRoutes(shown,routes,false)
  for(const {provider,model,kind} of routes) assert.equal(hiddenIndex(again).hasRoute(provider,model,kind),true)
})

test('official endpoint and subscriptions do not turn an arbitrary relay into an official provider', () => {
  const providers={ main:{baseURL:'https://api.openai.com/v1'}, openai:{baseURL:'https://relay.invalid/v1'}, own:{baseURL:'https://api.deepseek.com/v1'} }
  const editor={configuration:()=>[{entry:{options:{id:'llm',name:'@deepseek-ai/dsh-llm-pi-ai',config:{providers}}}}, {entry:{options:{id:'official',name:'@deepseek-ai/dsh-llm-openai-codex'}}}]}
  const directory=Object.keys(providers).map(provider=>({provider,settingsNs:'llm',declared:true}))
  directory.push({provider:'oauth',settingsNs:'official'})
  const protectedRoutes=readOurFreeModelRoutes({},editor,directory)
  for(const id of ['main','own','oauth']) assert.ok(protectedRoutes.has(id))
  assert.ok(!protectedRoutes.has('openai'))
})

test('transient visibility error retries while observed without replaying commands',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async(_,init)=>{
    assert.equal(init.body,undefined)
    return ++calls===1 ? new Response(null,{status:503}):answer({hidden:['p/m'],instance:'a',revision:1,writable:true})
  })
  const store=createVisibility({retryMs:10}); t.after(()=>store.dispose())
  const ready=Promise.withResolvers()
  const stop=store.subscribe(()=>{if(store.getSnapshot().status==='ready')ready.resolve()})
  await store.load();assert.equal(store.getSnapshot().status,'error')
  await Promise.race([ready.promise,wait(350)]);stop()
  assert.deepEqual(store.getSnapshot().value.hidden,['p/m']);assert.equal(calls,2)
})

test('a slow cold catalog shows a temporary native projection and then the enriched result',async t=>{
  const details=Promise.withResolvers(), interim=Promise.withResolvers()
  t.mock.method(globalThis,'fetch',()=>details.promise)
  const catalog=createCatalog({remote:{session:{modelCatalog:()=>({ok:true,value:{groups:[{id:'native',models:[]}]}})}}},{quickDelayMs:2})
  t.after(()=>catalog.dispose())
  const stop=catalog.subscribe(()=>{if(catalog.getSnapshot().source==='catalog')interim.resolve()})
  const loaded=catalog.load();await Promise.race([interim.promise,wait(350)])
  assert.equal(catalog.getSnapshot().refreshing,true);assert.equal(catalog.getSnapshot().groups[0].id,'native')
  details.resolve(answer({groups:[{id:'full',models:[]}]}));await loaded
  assert.equal(catalog.getSnapshot().groups[0].id,'full');stop()
})

test('full recheck forwards fresh facts only after successful persistence, never global alias deletion',async()=>{
  const events=[],saved=[]
  const verifier=createCapabilityVerifier({llm:{listProviders:()=>[{id:'r'}],listModels:()=>[{id:'acme/one'}]},
    learned:{meta:()=>({}),getExact:()=>({id:'acme/one',contextWindow:1024}),upsertEntries:rows=>saved.push(...rows),dropPublicAliases:()=>assert.fail('not during replacement')},
    fetch:async url=>Response.json(url===PUBLIC_SOURCES.modelsDevModels?{'acme/one':{type:'chat',limit:{context:32768}}}:{}),onLearned:event=>events.push(event)})
  const result=await verifier.start({mode:'public',fullScan:true,overwrite:true,fuzzyMatch:false})
  assert.equal(result.phase,'done');assert.equal(saved.length,1);assert.equal(events.length,1)
  assert.deepEqual(events[0].ids,['acme/one']);assert.deepEqual(events[0].contextIds,['acme/one']);assert.equal(events[0].freshFacts[0].contextWindow,32768)
  assert.ok(events[0].overwrite && events[0].fullScan);await verifier.dispose()
})

test('reviewed writes use the exact preview identity and route list over buffered Host transport',async t=>{
  const routes=new Map(), calls=[]
  const state={enabled:false,running:false,preview:false,overwrite:false,counts:{written:0,failed:0,skipped:0,pending:0},rows:[]}
  const bulk={inspect:()=>state,enable(opts){calls.push(opts);return Object.assign(state,opts,{enabled:true,previewId:'plan-1'})},
    applyPreview(input){calls.push(input);return {...state,previewId:null}},cancelPreview(){throw Error('not called')}}
  registerSupportRoutes({effect:fn=>fn()},{connection:{fetch:{register:r=>routes.set(r.path,r)}},bulk})
  t.mock.method(globalThis,'fetch',(url,init)=>routes.get(url).fetch(new Request('http://local'+url,init)))
  const api=createBulkEffortsApi({canEnableBulk:()=>true}); t.after(()=>api.dispose());await api.load()
  await api.enable({preview:true,overwrite:true})
  await assert.rejects(api.applyPreview({previewId:'plan-0',rows:[]}),/changed/)
  const rows=[{provider:'r',model:'m',contextWindow:32768,disableReasoning:true}]
  await api.applyPreview({previewId:'plan-1',rows});assert.deepEqual(calls,[{preview:true,overwrite:true},{previewId:'plan-1',rows}])
})
