// Register writes before parsing their bodies. A disconnected client may read back
// before the manager has even enqueued the mutation. Do not serialize downloads.
export function createWriteBarrier(waitMs = 3000) {
  const pending = new Set()
  return {
    async write(operation) {
      let finish
      const done = new Promise(resolve => { finish = resolve })
      pending.add(done)
      try { return await operation() }
      finally { pending.delete(done); finish() }
    },
    async read(operation, unavailable) {
      if (pending.size) {
        let timer
        try {
          const ready = await Promise.race([
            Promise.all(pending).then(() => true),
            new Promise(resolve => { timer = setTimeout(() => resolve(false), waitMs) }),
          ])
          if (!ready) return unavailable()
        } finally { clearTimeout(timer) }
      }
      return operation()
    },
  }
}
