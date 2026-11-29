import test from 'node:test'
import assert from 'node:assert/strict'
import { API } from '../lib/host-http.js'
import { registerVisibilityRoute } from '../lib/visibility-route.js'

function host(hidden) {
  let revision = 0
  let handler, stop
  const settings = {
    describe: () => [{ ns: 'the-model-list', revision, value: { hidden } }],
    async mutate(_ns, [operation], expected) {
      if (expected !== revision) throw Object.assign(new Error(), { code: 'SETTINGS_CONFLICT' })
      assert.deepEqual(operation.path, ['hidden'])
      hidden = operation.value
      revision++
    },
  }
  registerVisibilityRoute({ effect: register => { stop = register() } }, {
    connection: { fetch: { register: route => { handler = route.fetch; return () => {} } } },
    settings, namespace: 'the-model-list',
  })
  const request = body => handler(new Request('http://localhost' + API + '/visibility', body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
  return { request, stop }
}

const hide = (snapshot, model) => ({ instance: snapshot.instance, expectedRevision: snapshot.revision,
  visible: false, routes: [{ provider: 'relay', model }] })
const read = async h => (await (await h.request()).json()).value

test('a Host instance fence rejects a stale cross-Host write even with the same revision', async () => {
  const a = host(['relay/A']), b = host(['relay/B'])
  const before = await read(a), current = await read(b)
  assert.equal(before.revision, current.revision)
  assert.notEqual(before.instance, current.instance)
  const stale = await b.request(hide(before, 'target'))
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).error.code, 'visibility/instance')
  assert.deepEqual((await read(b)).hidden, ['relay/B'])
  const written = await b.request(hide(current, 'target'))
  assert.deepEqual((await written.json()).value.hidden, ['relay/B', 'relay/target'])
  const conflict = await b.request(hide(current, 'another'))
  assert.equal((await conflict.json()).error.code, 'visibility/conflict')
  b.stop()
  assert.equal((await b.request(hide(current, 'retired'))).status, 409)
})

test('the endpoint rejects whole-list replacements', async () => {
  const h = host(['relay/B'])
  const current = await read(h)
  const reply = await h.request({ ...hide(current, 'target'), hidden: ['relay/A'] })
  assert.equal(reply.status, 400)
  assert.deepEqual((await read(h)).hidden, current.hidden)
  h.stop()
})
