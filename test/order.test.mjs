import test from 'node:test'
import assert from 'node:assert/strict'
import { preferenceKey, checkedPreferences, readPreferences, toggleRoute, moveRoute } from '../client-src/selection-preferences.mjs'

test('transfer preferences are bounded, distinguish slash collisions and default to the shared picker',()=>{
 const pref=readPreferences(null), a=preferenceKey('a/b','c'),b=preferenceKey('a','b/c')
 assert.notEqual(a,b);assert.equal(pref.takeover,true);assert.equal(pref.byFamily,false)
 const next=toggleRoute(pref,'favorites',a)
 assert.deepEqual(checkedPreferences(next).favorites,[a]);assert.deepEqual(pref.favorites,[])
 assert.throws(()=>checkedPreferences({...pref,pins:[b,b]}));assert.throws(()=>checkedPreferences({...pref,order:['invalid']}))
})

test('dragging and keyboard reorder preserve filtered-out routes and never cross pin tiers',()=>{
 const [a,b,c,d]=['a','b','c','d'].map(id=>preferenceKey('p',id))
 const prefs=readPreferences({order:[a,b,c,d],pins:[a]})
 assert.equal(moveRoute(prefs,[a,b,c],a,b),prefs)
 assert.deepEqual(moveRoute(prefs,[b,d],d,b).order,[a,d,c,b]);assert.deepEqual(moveRoute(readPreferences(),[a,b,c],a,c).order,[b,c,a])
})
