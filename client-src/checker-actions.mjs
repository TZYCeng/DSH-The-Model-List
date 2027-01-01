/** Only the most recent operation in the same panel and Host may report a failure. */
export function createCheckerActions(verify, epoch) {
  let current
  const invalidate = () => { current = undefined }
  const perform = async (operation, report) => {
    const before = verify.getSnapshot()
    if (before.epoch !== epoch) return
    const action = { runId: before.snapshot?.state?.runId }
    current = action
    try {
      await operation()
    } catch (error) {
      if (current !== action || error?.name === 'AbortError') return
      const latest = verify.getSnapshot()
      if (latest.epoch === epoch && latest.snapshot?.state?.runId === action.runId && !latest.pending) {
        report(String(error?.message ?? error))
      }
    } finally {
      if (current === action) invalidate()
    }
  }
  return { perform, invalidate }
}
