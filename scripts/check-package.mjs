import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const listing = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const pack = Array.isArray(listing) ? listing[0] : listing[manifest.name]
if (pack?.name !== manifest.name || pack?.version !== manifest.version || !Array.isArray(pack.files)) {
  throw new Error('Unexpected npm pack metadata')
}
const paths = new Set(pack.files.map(file => file.path))
const forbidden = [...paths].filter(file => file === 'HANDOVER.md' || /^(?:code_engineer|node_modules|test|\.dsh-local|\.github)(?:\/|$)/i.test(file))
if (forbidden.length) throw new Error('Unpublishable paths: ' + forbidden.join(', '))
for (const path of ['client.js', 'index.js', 'relay-host.js', 'response-host.js', 'cordis.patch.yml', 'README.md', 'LICENSE', 'lib/response-compat/LICENSE',
  ...['index', 'normalize', 'structured', 'tagged-text', 'tools'].map(name => `lib/response-compat/${name}.js`), 'locale/zh.json', 'locale/relay/zh.json', 'locale/response/zh.json']) {
  if (!paths.has(path)) throw new Error('Missing package file: ' + path)
}
for (const key of ['./icon', './relay/icon', './response/icon']) {
  const target = manifest.exports[key]?.replace(/^\.\//, '')
  const file = pack.files.find(item => item.path === target)
  if (!file || file.size > 256 * 1024 || !target.endsWith('.png')) throw Error('Missing or oversized artwork: ' + key)
}
if (manifest.exports['./icon'] === manifest.exports['./relay/icon'] || manifest.exports['./relay/icon'] !== manifest.exports['./response/icon']) throw Error('Bundle and component artwork must stay distinct')
const screenshots = JSON.parse(readFileSync(new URL('../screenshots.json', import.meta.url), 'utf8'))
if (!paths.has('screenshots.json') || !Array.isArray(screenshots)) throw new Error('Missing or invalid screenshot manifest')
for (const asset of screenshots) {
  if (!paths.has(asset)) throw new Error('Missing package screenshot: ' + asset)
}
console.log(`${pack.name}@${pack.version}: ${paths.size} files checked`)
