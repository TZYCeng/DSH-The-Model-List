import assert from 'node:assert/strict'
import test from 'node:test'
import { createBulkEffortService } from '../lib/bulk-efforts.js'

test('stale catalog blocks bulk reads and preview writes before accessing settings', async () => {
  let touches = 0
  const blocked = () => { touches++; throw new Error('unexpected access') }
  const service = createBulkEffortService({
    isCatalogStale: () => true,
    readCatalog: blocked,
    settings: { describe: blocked, mutate: blocked },
    learned: { assertReadable: blocked },
    overrides: { read: blocked },
  })
  try {
    assert.throws(() => service.enable({ preview: true }), { code: 'bulk-efforts/read-unavailable' })
    assert.throws(() => service.enable({ preview: false }), { code: 'bulk-efforts/read-unavailable' })
    assert.throws(() => service.applyPreview({}), { code: 'bulk-efforts/stale-preview' })
    await service.whenSettled()
    assert.equal(touches, 0)
  } finally {
    service.dispose()
  }
})
