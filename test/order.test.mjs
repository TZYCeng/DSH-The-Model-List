import test from 'node:test'
import assert from 'node:assert/strict'
import { preferenceKey, checkedPreferences, readPreferences, toggleRoute, moveRoute } from '../client-src/selection-preferences.mjs'
import { familySearch } from '../client-src/selector-picker.mjs'

test('transfer preferences are bounded, distinguish slash collisions and default to the shared picker',()=>{
 const pref=readPreferences(null), a=preferenceKey('a/b','c'),b=preferenceKey('a','b/c')
 assert.notEqual(a,b);assert.equal(pref.takeover,true);assert.equal(pref.byFamily,true)
 const next=toggleRoute(pref,'favorites',a)
 assert.deepEqual(checkedPreferences(next).favorites,[a]);assert.deepEqual(pref.favorites,[])
 assert.throws(()=>checkedPreferences({...pref,pins:[b,b]}));assert.throws(()=>checkedPreferences({...pref,order:['invalid']}))
})

test('dragging and keyboard reorder preserve filtered-out routes and never cross pin tiers',()=>{
 const [a,b,c,d]=['a','b','c','d'].map(id=>preferenceKey('p',id))
 const prefs=readPreferences({order:[a,b,c,d],pins:[a]})
 assert.equal(moveRoute(prefs,[a,b,c],a,b),prefs)
 assert.deepEqual(moveRoute(prefs,[b,d],d,b).order,[a,d,c,b]);assert.deepEqual(moveRoute(readPreferences(),[a,b,c],a,c).order,[b,c,a])
 assert.deepEqual(moveRoute(readPreferences(),[b,d],d,b,[a,b,c,d]).order,[a,d,c,b])
 assert.deepEqual(moveRoute(readPreferences({order:[a,b]}),[b,d],d,b,[a,b,c,d]).order,[a,d,c,b])
 const other=preferenceKey('other','model')
 const partial=readPreferences({order:[a,other,b],pins:[c]})
 assert.deepEqual(moveRoute(partial,[c,b,d],d,b,[c,a,b,d]).order,[a,other,d,c,b])
})

test('unclassified family search accepts all display labels',()=>{
 const families=[{family:'Other',rows:[{key:'other',provider:'relay',label:'Relay · custom',id:'custom'}]}]
 for (const query of ['Other','未分类','Unclassified']) assert.deepEqual(familySearch(families,query).rows.map(row=>row.key),['other'])
})
