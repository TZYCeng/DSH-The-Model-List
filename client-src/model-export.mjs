const React = require('react')
const h = React.createElement

import { API } from './constants.mjs'

async function download(signal, save) {
  const response = await fetch(API + '/export?type=models', {
    headers: { accept: 'text/csv' }, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
  })
  signal.throwIfAborted()
  if (!response.ok) {
    let detail = ''
    try { detail = (await response.json())?.error?.message ?? '' } catch { /* use the HTTP status */ }
    throw new Error('HTTP ' + response.status + (detail ? ': ' + detail : ''))
  }
  if (!/^text\/csv(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw new Error('Expected a CSV response.')
  const filename = /filename="([A-Za-z0-9_.-]+\.csv)"/i.exec(response.headers.get('content-disposition') ?? '')?.[1]
  const blob = await response.blob()
  signal.throwIfAborted()
  save(blob, filename ?? 'the-model-list-models.csv')
}

// A stalled body must not block retrying, even if the transport ignores abort.
async function boundedDownload(controller, save) {
  const { signal } = controller
  const timer = setTimeout(() => controller.abort(new Error('CSV download timed out')), 120_000)
  let stop
  const aborted = new Promise((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    signal.throwIfAborted()
    await Promise.race([download(signal, save), aborted])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

export function ModelCsvExport({ catalog, epoch, t }) {
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState(null)
  const active = React.useRef(null)
  const link = React.useRef(null)
  React.useEffect(() => () => { active.current?.cancel() }, [])

  const start = () => {
    if (active.current || catalog.getSnapshot().epoch !== epoch) return
    const controller = new AbortController()
    let unsubscribe
    const release = () => { active.current = null; unsubscribe?.() }
    const job = { cancel() { release(); controller.abort() } }
    active.current = job
    unsubscribe = catalog.subscribe(() => {
      if (catalog.getSnapshot().epoch === epoch) return
      job.cancel()
      setPending(false)
      setError(null)
    })
    setPending(true)
    setError(null)
    void boundedDownload(controller, (blob, filename) => {
      const anchor = link.current
      if (!anchor || active.current !== job || catalog.getSnapshot().epoch !== epoch) return
      const href = URL.createObjectURL(blob)
      try {
        anchor.href = href
        anchor.download = filename
        anchor.click()
      } finally {
        anchor.removeAttribute('href')
        setTimeout(() => URL.revokeObjectURL(href), 1000)
      }
    }).catch(error => {
      if (active.current === job) setError(String(error?.message ?? error))
    }).finally(() => {
      if (active.current !== job) return
      release()
      setPending(false)
    })
  }

  return h(React.Fragment, null,
    h('a', { hidden: true, ref: link, rel: 'noopener' }),
    h('button', { type: 'button', className: 'mvp_button', disabled: pending,
      title: t('export.modelsTitle'), onClick: start }, t('export.models')),
    h('span', { className: 'mvp_exportStatus', role: 'status' }, pending ? t('export.preparing') : ''),
    error ? h('span', { className: 'mvp_exportStatus', role: 'alert' }, t('export.failed', { message: error })) : null,
  )
}
