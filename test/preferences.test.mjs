import test from 'node:test'
import assert from 'node:assert/strict'
import { registerVisibilityRoute } from '../lib/visibility-route.js'
import { createVisibility } from '../client-src/catalog-store.mjs'
import { preferenceKey } from '../client-src/selection-preferences.mjs'

test('preferences share the visibility revision; stale pages and malformed pairs cannot overwrite them',async t=>{
  const doc={hidden:['p/hidden']};let rev=1,requests=0,route
  registerVisibilityRoute({effect:initialize=>initialize()},{connection:{fetch:{register:r=>{route=r}}},namespace:'mine',settings:{
    describe:()=>[{ns:'mine',value:doc,revision:rev}],
    mutate:async (ns,ops,expected)=>{assert.equal(expected,rev);assert.equal(ns,'mine');requests++;for(const op of ops){doc[op.path[0]]=op.value}rev++},
  }})
  t.mock.method(globalThis,'fetch',(url,init)=>route.fetch(new Request('http://local'+url,init)))
  const client=createVisibility();t.after(()=>client.dispose());await client.load();const initial=client.getSnapshot()
  assert.ok(initial.value.preferences.takeover);assert.equal(initial.value.preferences.byFamily,false)
  const prefs={...initial.value.preferences,byFamily:true,pins:[preferenceKey('r','name/with-slash')]}
  assert.equal(await client.savePreferences(prefs,initial),true);assert.equal(await client.savePreferences(initial.value.preferences,initial),false)
  assert.deepEqual(client.getSnapshot().value.preferences,prefs);assert.equal(requests,1);assert.deepEqual(doc.hidden,['p/hidden'])
  const invalid=await fetch('/visibility',{method:'POST',body:JSON.stringify({instance:initial.instance,expectedRevision:rev,preferences:{...prefs,pins:['not-a-pair']}})})
  assert.equal(invalid.status,400);assert.equal(requests,1)
  assert.equal(await client.writeRoutes([{provider:'p',model:'second'}],false),true)
  assert.deepEqual(client.getSnapshot().value.preferences,prefs);assert.deepEqual(doc.hidden,['p/hidden','p/second'])
})
