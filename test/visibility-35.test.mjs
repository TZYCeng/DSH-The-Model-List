import test from 'node:test'
import assert from 'node:assert/strict'
import { registerVisibilityRoute } from '../lib/visibility-route.js'
import { registerVisibleCatalog } from '../lib/visible-catalog.js'

const first = { provider: 'north', model: 'writer' }
const second = { provider: 'south', model: 'writer' }
const vector = { provider: 'north', model: 'text-embedding-3-small', kind: 'embedding' }
const native = { groups: [
  { id: 'north', models: [{ id: first.model }, { id: vector.model, kind: vector.kind }] },
  { id: 'south', models: [{ id: second.model }] },
] }

function mount(value = { hidden: [] }) {
  const row = { ns: 'menu', value, revision: 0 }
  const status = { reads: 0 }
  const settings = {
    describe() {
      status.reads++
      if (status.offline) throw Error('offline')
      return [row]
    },
    mutate(ns, [change], revision) {
     if (status.reject) throw Error('rejected')
      if (status.ignore) return
      assert.equal(ns, row.ns)
      assert.equal(revision, row.revision)
      value[change.path[0]] = change.value
      row.revision++
    },
  }
  const modelController = { catalog: async () => native }
  const scope = { modelController, effect: run => run(), inject: (_, run) => run(scope) }
  const common = { namespace: row.ns, visibilityState: {} }
  const projection = registerVisibleCatalog(scope, { ...common, getSettings: () => settings,
    getPreferences: () => ({}), liveList: () => status.fallback ?? [], overrides: { list: () => status.entries },
  })
  const routes = new Map()
  const connection = { fetch: { register(route) { routes.set(route.path.split('/').at(-1), route.fetch) } } }
  registerVisibilityRoute(scope, { ...common, connection, settings, readCatalog: projection.readCatalog })
  async function call(body, path = 'visibility') {
    const request = new Request('http://localhost/', body ? { method: 'POST', body: JSON.stringify(body) } : {})
    const response = await routes.get(path)(request)
    return { status: response.status, ...(await response.json()) }
  }
  const write = ({ instance, revision }, routes, visible) => call({ instance, expectedRevision: revision, routes, visible })
  const providers = async () => (await modelController.catalog()).groups.map(group => group.id)
  return { call, write, providers, status, projection, value }
}

test('single hide, stale reactive fallback, reload and show preserve the other provider', async () => {
  const a = mount()
  const saved = await a.write((await a.call()).value, [first], false)
  assert.equal(saved.status, 200)
  a.status.offline = true
  assert.deepEqual(await a.providers(), ['south'])
  assert.equal((await a.call()).status, 503)
  const b = mount(structuredClone(a.value))
  assert.deepEqual(await b.providers(), ['south'])
  assert.equal(b.status.reads, 1)
  assert.deepEqual((await b.call(undefined, 'catalog')).value.groups, native.groups)
  assert.equal((await b.write((await b.call()).value, [first], true)).status, 200)
  assert.deepEqual(await b.providers(), ['north', 'south'])
})

test('batch editing explicitly shows a default-hidden model across reload', async () => {
  const a = mount()
  const visible = x => x.projection.createRouteFilter()(vector.provider, vector.model, vector.kind)
  assert.equal(visible(a), false)
  const shown = await a.write((await a.call()).value, [vector, second], true)
  assert.equal(shown.status, 200)
  const b = mount(structuredClone(a.value))
  assert.equal(visible(b), true)
  assert.equal((await b.write((await b.call()).value, [vector, second], false)).status, 200)
  assert.equal(visible(b), false)
  assert.deepEqual(await b.providers(), ['north'])
})

test('rejected and conflicting writes never become projected state', async () => {
  const a = mount()
  const initial = (await a.call()).value
  a.status.reject = true
  assert.equal((await a.write(initial, [first], false)).status, 503)
  assert.deepEqual(await a.providers(), ['north', 'south'])
  a.status.reject = false
  assert.equal((await a.write(initial, [first], false)).status, 200)
  assert.equal((await a.write(initial, [second], false)).status, 409)
  assert.deepEqual(await a.providers(), ['south'])
})

test('startup fallback, later authoritative replacement, overrides and opt-out', async () => {
  const a = mount()
  a.status.offline = true
  a.status.fallback = ['north/writer']
  assert.deepEqual(await a.providers(), ['south'])
  a.status.offline = false
  a.status.entries = [{ ...second, kind: 'embedding' }]
  assert.deepEqual(await a.providers(), ['north'])
  a.status.entries = []
  a.value.hidden = ['north/writer']
  assert.deepEqual(await a.providers(), ['south'])
  a.value.pickerPreferences = { takeover: false }
  assert.deepEqual(await a.providers(), ['north', 'south'])
})

test('a default-hidden route cannot mask an ignored explicit hide', async () => {
  const a = mount()
  a.status.ignore = true
  assert.equal((await a.write((await a.call()).value, [vector], false)).status, 503)
  assert.deepEqual(a.value.hidden, [])
})

test('ordered opposite writes and repeated hides preserve exact slash boundaries', async () => {
  const a = mount()
  const route = { provider: 'north/east', model: 'writer' }
  const hidden = await a.write((await a.call()).value, [route], false)
  assert.equal(hidden.status, 200)
  const filter = a.projection.createRouteFilter()
  assert.equal(filter(route.provider, route.model), false)
  assert.equal(filter('north', 'east/writer'), true)
  const same = await a.write(hidden.value, [route], false)
  assert.equal(same.value.revision, hidden.value.revision)
  assert.equal((await a.write(same.value, [route], true)).status, 200)
  assert.equal(a.projection.createRouteFilter()(route.provider, route.model), true)
})
