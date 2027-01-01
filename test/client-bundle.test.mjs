import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import { AUXILIARY_CARD, MODELS_CSS } from '../client-src/css.mjs'
import { WALLPAPER_MODELS_CSS } from '../client-src/wallpaper-style.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const code = readFileSync(join(root, 'client.js'), 'utf8')

/** Minimal React surface needed by the factory's top level. */
const react = {
  createElement: () => ({}),
  createContext: () => ({ Provider: null, Consumer: null }),
  Fragment: 'Fragment',
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useMemo: (factory) => factory(),
  useRef: (value) => ({ current: value }),
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
}

/** Evaluate client.js against a fake `window.__ModuleLoader__`. */
function loadClient() {
  const registered = []
  const styles = []
  let exported
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          registered.push(definition.id)
          exported = definition.factory((name) => {
            if (name === 'react') return react
            throw new Error('unexpected require: ' + name)
          })
        },
      },
    },
    document: {
      baseURI: 'http://127.0.0.1:1/',
      createElement: () => ({ dataset: {}, remove() { styles.splice(styles.indexOf(this), 1) } }),
      head: { appendChild: (node) => styles.push(node) },
    },
    URL, AbortController,
    fetch: async () => Response.json({ ok: true, value: { features: [] } }),
    console,
    setTimeout,
    clearTimeout,
    clearInterval,
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  return { registered, exported, styles }
}

test('client.js registers under the exact package name', () => {
  const { registered } = loadClient()
  assert.deepEqual(registered, [pkg.name])
})

test('client.js factory returns a usable module', () => {
  const { exported } = loadClient()
  assert.ok(Array.isArray(exported.inject))
  assert.deepEqual(Array.from(exported.inject), ['slots', 'locale', 'remote'])
  assert.equal(typeof exported.apply, 'function')
})

test('model directory contributes only to the native Models footer', () => {
  const { exported, styles } = loadClient()
  const registrations = []
  const effects = []
  const watched = []
  exported.apply({
    effect: (fn) => { effects.push(fn()) },
    on: () => () => {},
    inject: () => {},
    locale: { register: () => () => {} },
    remote: {},
    slots: {
      inject: (key, mount) => { watched.push(key); effects.push(mount()) },
      register: (options, component) => {
        registrations.push({ options: { ...options }, component })
        return () => { registrations.pop() }
      },
    },
  })

  assert.deepEqual(watched, ['settings.models.footer'])
  assert.deepEqual(registrations.map((entry) => entry.options), [
    { name: 'settings.models.footer', id: 'the-model-list', locale: 'the-model-list' },
  ])
  assert.equal(typeof registrations[0].component, 'function')
  assert.match(styles[0].textContent, /@scope \(\.mvp_page\)/)
  assert.match(styles[0].textContent, /\.mvp_modelNav\[data-mvp-model-view\]:not\(\[data-mvp-model-view="providers"\]\)/)
  // The bundle writer indents multiline templates as part of the module body.
  const withoutIndent = text => text.trim().replace(/^[ \t]+/gm, '')
  assert.ok(withoutIndent(styles[0].textContent).endsWith(withoutIndent(WALLPAPER_MODELS_CSS)))
  for (const dispose of effects.reverse()) dispose?.()
  assert.equal(registrations.length, 0)
  assert.equal(styles.length, 0)
})

test('only Model tools exposes the native auxiliary picker and its retry state, with scoped card styling', () => {
  const footer = '[data-slot="settings.models.footer"]'
  assert.equal(AUXILIARY_CARD, `section[aria-label][aria-busy]:not([data-plugin-models]):has(+ ${footer})`)
  const error = `p[role="alert"]:has(+ ${footer})`
  const toolView = '.mvp_modelNav[data-mvp-model-view="tools"]'
  assert.doesNotMatch(MODELS_CSS, /mvp_toolsNav/)
  const guard = `:scope:not(:has(${toolView})) > :is(${AUXILIARY_CARD}, ${error})`
  assert.ok(MODELS_CSS.includes(guard + ' {\n    display: none;'))
  assert.ok(MODELS_CSS.includes(`:scope:has(> ${footer} ${toolView}) {`))
  assert.ok(MODELS_CSS.includes(`& > ${error} { display: block; }`))
  assert.ok(MODELS_CSS.includes('div:has(button[aria-haspopup="menu"])'))
  const heading = `:scope > ${AUXILIARY_CARD} > div:first-child > h3::before`
  assert.ok(MODELS_CSS.includes(`${heading},\n  .mvp_page :is(.mvp_title, .mvp_cardTitle)::before`))
  assert.ok(!WALLPAPER_MODELS_CSS.includes(heading), 'theme-specific styles must not duplicate the shared heading')
})

test('Wallpaper Engine styles stay in Models and leave the settings backdrop to DSH', () => {
  const anchor = '[data-slot="settings.section"] :has(> [data-slot="settings.models.footer"] .mvp_modelNav)'
  assert.ok(WALLPAPER_MODELS_CSS.trimStart().startsWith('@scope (body[data-we-adapter] ' + anchor + ')'))
  assert.ok(MODELS_CSS.includes('@scope (' + anchor + ')'))
  assert.ok(MODELS_CSS.includes('[data-slot="settings.models.footer"] .mvp_modelNav[data-mvp-model-view]'))
  assert.ok(MODELS_CSS.includes('> div:first-child:has(> h2) > p'))
  assert.doesNotMatch(WALLPAPER_MODELS_CSS, /data-we-glass|data-we-wallpaper|data-shortcut-modal|var\(--dsw-alias-bg-base\)/)
  assert.doesNotMatch(MODELS_CSS, /data-shortcut-modal|data-we-adapter|--dsw-alias-[\w-]+\s*:/)
  assert.match(WALLPAPER_MODELS_CSS, /--dsw-alias-settings-card-fill:\s*var\(--mvp-we-card\)/)
  assert.match(WALLPAPER_MODELS_CSS, /--dsw-alias-bg-module-platform:\s*var\(--mvp-we-inset\)/)
  assert.match(WALLPAPER_MODELS_CSS, /\.mvp_dialog\s*\{\s*background-color:\s*var\(--mvp-we-card\)/)
  assert.match(WALLPAPER_MODELS_CSS, /\.mvp_thumb\s*\{\s*background-color:\s*var\(--dsw-alias-label-primary\)/)
  assert.ok(!pkg.dsh.client.inject.includes('dsh-plugin-wallpaper-engine'))
})

test('root artwork remains distinct from all three component images without changing the client entry', () => {
  const art = file => {
    const png = readFileSync(join(root, file))
    assert.ok(png.length > 0 && png.length <= 256 * 1024)
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.readUInt32BE(16), png.readUInt32BE(20))
    return 'data:image/png;base64,' + png.toString('base64')
  }
  assert.equal(pkg.icon, pkg.exports['./icon'])
  assert.equal(pkg.exports['./response/icon'], pkg.exports['./relay/icon'])
  const bundle = art(pkg.icon), component = art(pkg.exports['./relay/icon'])
  assert.notEqual(bundle === component, true)
  const { exported, styles } = loadClient()
  const effects = []
  exported.apply({ effect: fn => { effects.push(fn()) }, on: () => () => {}, inject() {}, remote: {},
    locale: { register: () => () => {} }, slots: { inject() {} } })
  const css = styles[0].textContent
  assert.ok(css.includes('[data-plugin-rows] :is([data-plugin-row="include:the-model-list"],[data-plugin-row="the-model-list"])'))
  assert.ok(css.includes('content:url(' + JSON.stringify(component) + ')'))
  assert.ok(!css.includes(bundle))
  for (const dispose of effects.reverse()) dispose?.()
  assert.equal(styles.length, 0)
})

test('installed DSH resolves localized icon metadata without falling back', { skip: !process.env.TML_TEST_DSH_INSTALL }, async () => {
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const fromHost = createRequire(join(process.env.TML_TEST_DSH_INSTALL, 'package.json'))
  const { readPluginMeta } = await import(pathToFileURL(fromHost.resolve('@deepseek-ai/dsh-app-boot')).href)
  for (const suffix of ['', '/relay', '/response']) {
    const meta = readPluginMeta(pkg.name + suffix, pathToFileURL(join(root, 'package.json')).href)
    assert.equal(meta?.error, undefined)
    assert.ok(meta?.title?.zh && meta.title.en && meta.description?.zh && meta.description.en)
    const png = readFileSync(join(root, pkg.exports['.' + suffix + '/icon']))
    assert.ok(meta?.icon === 'data:image/png;base64,' + png.toString('base64'), 'unexpected artwork: ' + suffix)
  }
})

test('the shipped main client contains only optional metadata and a native ESM loading point', () => {
  for (const marker of ['mvp_familyHeading', 'mvp_sad_', 'mvp_commandModeRow', 'patchModelCommand',
    'commandMode.help', 'subagent.nativeOff', 'createCommandModeApi', 'createSubagentDescriptionsApi']) {
    assert.equal(code.includes(marker), false, marker)
  }
  assert.ok(code.includes('/features/client/'))
  assert.ok(/\bimport\(\w+\)/.test(code))
})
