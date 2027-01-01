const MAX_ACTIVE_BATCH_LINES = 3
const FAILED_SOURCES = new Set(['http', 'failed', 'too-large', 'bad-json'])

export function routeLabel(checker) {
  return checker?.provider && checker?.model ? `${checker.provider}/${checker.model}` : null
}

// Only needed by the expanded panel. Retain a bounded preview, not every running batch.
export function checkerDetails(progress, running, runMode, t) {
  const routing = []
  if (Number.isFinite(progress?.catalogTargets)) routing.push(t('checker.catalogTargets', { count: progress.catalogTargets }))
  if (runMode !== 'checker' && Number.isFinite(progress?.catalogMatches)) {
    routing.push(t('checker.catalogMatches', { count: progress.catalogMatches }))
  }
  if (runMode !== 'checker' && Number.isFinite(progress?.publicReliable) && progress?.phase !== 'idle') {
    routing.push(t('checker.reliable', { count: progress.publicReliable }))
  }
  if (Number.isFinite(progress?.checkerTargets)) routing.push(t('checker.checkerTargets', { count: progress.checkerTargets }))
  const target = routeLabel(progress?.checker)
  if (target !== null && runMode !== 'public') routing.push(t('checker.usedRoute', { target }))
  const searchBackends = ['dsh-free-search', 'host-web'].flatMap((backend) => {
    const count = progress?.searchBackends?.[backend]
    return Number.isFinite(count) && count > 0 ? [t('checker.searchBackend.' + backend, { count })] : []
  })

  const activeBatches = []
  let moreBatches = 0
  if (running && Array.isArray(progress?.batches)) {
    for (const batch of progress.batches) {
      if (batch?.status !== 'running') continue
      if (activeBatches.length < MAX_ACTIVE_BATCH_LINES) activeBatches.push(batch)
      else moreBatches++
    }
  }

  const sources = Array.isArray(progress?.sources) ? progress.sources : []
  let complete = 0
  let failed = 0
  for (const source of sources) {
    if (source.status === 'ok' || source.status === 'empty') complete++
    else if (FAILED_SOURCES.has(source.status)) failed++
  }
  return { routing, searchBackends, activeBatches, moreBatches, sources, complete, sourceFailures: progress?.sourceFailures ?? failed }
}
