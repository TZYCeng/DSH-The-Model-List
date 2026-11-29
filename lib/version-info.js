/** This private successor is installed locally, not published under the archived npm name. */
import manifest from '../package.json' with { type: 'json' }

export function createVersionInfo() {
  const read = async () => ({ current: manifest.version, package: manifest.name, source: 'local', latest: null, comparison: null, error: null })
  return { read, dispose() {} }
}
