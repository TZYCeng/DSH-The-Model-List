const React = require('react')
const h = React.createElement

import { ENTRY, MODELS_FOOTER_SLOT, NS } from './constants.mjs'
import { DIRECTORY_EN, DIRECTORY_ZH } from './directory-dict.mjs'
import { ORDER_EN, ORDER_ZH, ORDER_CSS } from './order-view.mjs'
import componentIcon from './component-icon.png'
import { DICT } from './dict.mjs'
import { FEATURE_EN, FEATURE_ZH } from './feature-strings.mjs'
import { CHECKER_EN, CHECKER_ZH } from './checker-dict.mjs'
import { SUPPORT_DICT } from './support-dict.mjs'
import { CSS, MODELS_CSS } from './css.mjs'
import { CHECKER_CSS } from './checker-style.mjs'
import { WALLPAPER_MODELS_CSS } from './wallpaper-style.mjs'
import { setClientTraceSession } from './diagnostic-events.mjs'
import { catalogAdvertisesBulk, createCatalog, createOverrides, createVerifyApi, createVisibility } from './catalog-store.mjs'
import { makeSection } from './settings-section.mjs'
import { installComposerFilter } from './composer-filter.mjs'
import { createOptionalClients } from './optional-loader.mjs'

// Settings uses same-origin routes. The native model RPC is an optional fallback.
const inject = ['slots', 'locale', 'remote']

function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, {
    ...DICT,
    en: { ...DICT.en, ...ORDER_EN, ...DIRECTORY_EN, ...CHECKER_EN, ...SUPPORT_DICT.en, ...FEATURE_EN },
    zh: { ...DICT.zh, ...ORDER_ZH, ...DIRECTORY_ZH, ...CHECKER_ZH, ...SUPPORT_DICT.zh, ...FEATURE_ZH },
  }), 'the-model-list: dictionaries')

  ctx.effect(() => {
    const tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-model-visibility'
    const directoryIcon = `[data-plugin-rows] :is([data-plugin-row="include:the-model-list"],[data-plugin-row="the-model-list"]) img[width="30"][height="30"]{content:url(${JSON.stringify(componentIcon)})}`
    tag.textContent = directoryIcon + '\n' + MODELS_CSS + '\n@scope (.mvp_page) {\n' + CSS + CHECKER_CSS + ORDER_CSS + '\n}\n' + WALLPAPER_MODELS_CSS
    document.head.appendChild(tag)
    return () => { tag.remove() }
  }, 'the-model-list: models styles')

  const visibility = createVisibility()
  const catalog = createCatalog(ctx)
  const overrides = createOverrides()
  const verify = createVerifyApi({ canEnableBulk: () => catalogAdvertisesBulk(catalog.getSnapshot()) })
  const optional = createOptionalClients({ ctx, React, visibility })

  ctx.effect(() => {
    const disposers = []
    void optional.reset()
    disposers.push(
      ctx.on('connection/reset', () => {
        // Never flush buffered diagnostics into a different Host identity.
        setClientTraceSession(null)
        // A different Host may now own the same URL; fence queued visibility
        // intents before publishing the reset or reading the replacement Host.
        void optional.reset()
        visibility.invalidate({ reset: true })
        for (const store of [catalog, overrides, verify, verify.bulk]) void store.invalidate({ reset: true })
      }),
    )
    if (ctx.remote !== undefined && typeof ctx.remote.$on === 'function') {
      for (const event of ['llm/adapters-updated', 'llm/models-updated']) {
        disposers.push(ctx.remote.$on(event, () => {
          void catalog.invalidate({ fresh: true })
          void verify.bulk.invalidate()
          optional.onModels()
        }))
      }
      disposers.push(ctx.remote.$on('settings/document-updated', (namespace, revision) => {
        // Visibility changes affect projections, not the unfiltered directory or bulk plan.
        if (namespace !== ENTRY) {
          void catalog.invalidate()
          void verify.bulk.invalidate()
        }
        void visibility.invalidate(namespace === ENTRY ? { revision } : undefined)
        optional.onSettings(namespace)
      }))
      for (const event of ['credentials/record-updated', 'credentials/reference-updated']) {
        disposers.push(ctx.remote.$on(event, () => { void catalog.invalidate() }))
      }
    }
    return () => {
      setClientTraceSession(null)
      for (const store of [visibility, catalog, overrides, verify, optional]) store.dispose()
      for (const dispose of disposers) {
        try {
          dispose()
        } catch (_error) {
          // A source may already be gone during teardown.
        }
      }
    }
  }, 'the-model-list: catalog refresh')

  const Section = makeSection(visibility, catalog, overrides, verify, optional)
  ctx.slots.inject(MODELS_FOOTER_SLOT, () => ctx.slots.register({
    name: MODELS_FOOTER_SLOT,
    id: ENTRY,
    locale: NS,
  }, Section))

  ctx.inject(['modelDirectories'], (scope) => {
    installComposerFilter(scope, visibility, overrides)
  })
}

export { inject, apply }
