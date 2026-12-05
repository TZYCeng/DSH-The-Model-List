/** Dictionary namespace owned by this plugin. */
export const NS = 'the-model-list'
/** Host entry id from cordis.patch.yml; also the settings namespace. */
export const ENTRY = 'the-model-list'
/** Config field persisted by the Host settings document. */
export const FIELD = 'hidden'
/** Footer contribution belongs to the native Settings → Models section. */
export const MODELS_FOOTER_SLOT = 'settings.models.footer'
/**
 * Same-origin route the Host half registers through `connection.fetch`.
 * Resolved against the page base so a reverse-proxy prefix is preserved.
 */
export const API = (() => {
  if (typeof document === 'undefined') return '/api/dsh-the-model-list'
  try {
    return new URL('api/dsh-the-model-list', document.baseURI).pathname
  } catch (_error) {
    return '/api/dsh-the-model-list'
  }
})()
