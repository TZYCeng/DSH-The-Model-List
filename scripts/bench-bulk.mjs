/** Run with node --import ./test/setup.mjs scripts/bench-bulk.mjs. No provider or network access. */
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import { createLearnedCatalog } from '../lib/learned-catalog.js'
import { createBulkEffortService } from '../lib/bulk-efforts.js'
import { createCapabilityVerifier } from '../lib/check-catalog.js'
import { PUBLIC_SOURCES } from '../lib/public-catalog.js'
const scratch = process.env.DSH_HOME
assert.ok(scratch && path.resolve(path.dirname(scratch)) === path.resolve(os.tmpdir()) && path.basename(scratch).startsWith('mv-test-home-'), 'Run via test/setup.mjs')
async function run(n) {
  const ns = 'include:llm-pi-ai', provider = 'relay'
  const models = Array.from({length:n}, (_,i) => ({id:`acme/orbit-${i}`}))
  const route = {api:'openai-completions',baseURL:'https://gateway.invalid/v1',models}, doc = {providers:{relay:route}}
  let rev=0, describes=0, dispatches=0, reads=0
  const settings = {
    describe() { describes++; return [{ns,revision:rev,value:doc,user:doc}] },
    async mutate(key,ops,expected) {
      assert.equal(key,ns); assert.equal(expected,rev); dispatches++
      for (const {op,path,value} of ops) {
        assert.equal(op,'set'); const parent=path.slice(0,-1).reduce((p,k)=>p[k],doc)
        parent[path.at(-1)] = structuredClone(value)
      }
      rev++
    },
  }
  const configEditor = {configuration:()=>[{entry:{options:{id:ns,name:'@deepseek-ai/dsh-llm-pi-ai',config:doc}},override:doc,inherited:{}}]}
  const adapter = {current:()=>rev,profileOf:()=>({...route,provider}),modelOf:(_,p,id)=>({provider:p,id,api:route.api,baseUrl:route.baseURL,input:models.find(r=>r.id===id).input??['text']})}
  const llm = {adapters:new Map([[provider,{adapter}]]),listConfigurableProviders:()=>[{provider,settingsNs:ns,declared:true,settingsPath:['providers',provider]}],listProviders:()=>[{id:provider}],listModels:()=>models.map(({id})=>({id}))}
  const learned = createLearnedCatalog({file:path.join(scratch,`bench-${n}.json`)})
  const strict = learned.assertReadable
  learned.assertReadable=(...args)=>{reads++;return strict(...args)}
  const overrides={read:()=>({overrides:[]})}
  const bulk=createBulkEffortService({settings,configEditor,llm,learned,overrides,readCatalog:()=>null})
  const verifier=createCapabilityVerifier({llm,settings,configEditor,learned,overrides,
    fetch:async url=>Response.json(url===PUBLIC_SOURCES.modelsDevModels?Object.fromEntries(models.map(({id})=>[id,{id,type:'chat',modalities:{input:['text','image']}}])):{}),
    onLearned:e=>bulk.reconcile(e)})
  try {
    const s=await verifier.start({mode:'public'})
    assert.equal(s.done,n)
    reads=dispatches=describes=0
    const start=performance.now();bulk.enable();const result=await bulk.whenSettled()
    const ms=Number((performance.now()-start).toFixed(1))
    assert.equal(result.counts.written,n)
    for (const row of models) assert.deepEqual(row.input,['text','image'])
    console.log({models:n,ms,strictReads:reads,describes,dispatches})
  } finally { bulk.dispose();await verifier.dispose() }
}
for(const n of [10,50,100,200,500]) await run(n)
