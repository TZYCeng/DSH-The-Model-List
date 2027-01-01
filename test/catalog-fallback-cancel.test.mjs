import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { createCatalog } from '../client-src/catalog-requests.mjs'

for (const outcome of ['success', 'reset', 'dispose', 'failure']) {
  test(`cold fallback after primary ${outcome}`, async t => {
    const primary = Promise.withResolvers()
    const fallback = Promise.withResolvers()
    const started = Promise.withResolvers()
    let calls = 0
    t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
      if (url.endsWith('/models')) return primary.promise
      assert.ok(url.endsWith('/visibility/catalog'))
      started.resolve(signal)
      // Deliberately deliver a 404 even if the request was cancelled.
      return fallback.promise
    })
    const catalog = createCatalog({ remote: { models: { catalog: async () => {
      calls++
      return { ok: true, value: { groups: [{}] } }
    } } } }, { timeoutMs: 5000 })
    t.after(() => catalog.dispose())
    const pending = catalog.load()
    const signal = await Promise.race([started.promise, pending])
    assert.ok(signal, 'missing fallback')
    if (outcome === 'reset') await catalog.invalidate({ reset: true })
    if (outcome === 'dispose') catalog.dispose()
    const failed = outcome === 'failure'
    primary.resolve(Response.json({ ok: true, value: failed ? {} : { groups: [{}] } }))
    if (!failed) await pending
    await settle()
    const cancelled = signal.aborted
    fallback.resolve(new Response(null, { status: 404 }))
    await pending
    await settle()
    assert.equal(calls, failed ? 1 : 0)
    assert.equal(cancelled, !failed)
    if (failed) assert.equal(catalog.getSnapshot().source, 'catalog')
    if (outcome === 'success') assert.equal(catalog.getSnapshot().source, 'host')
  })
}
