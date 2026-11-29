const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0
const positive = value => Number.isSafeInteger(value) && value > 0

function fields(value, allowed, label) {
  if (!record(value) || Object.keys(value).some(key => !allowed.includes(key))) {
    throw new TypeError(`Invalid fields in Messages relay ${label}`)
  }
}

function messagesUrl(baseURL) {
  const invalid = () => new TypeError('Messages relay baseURL must be HTTPS or loopback HTTP, with no credentials, query, or fragment')
  if (!text(baseURL) || !/^https?:\/\//i.test(baseURL) || /[\s\\?#]/u.test(baseURL)) throw invalid()
  let endpoint
  try { endpoint = new URL(baseURL) } catch { throw invalid() }
  const loopback = ['localhost', '[::1]'].includes(endpoint.hostname) || /^127(?:\.\d{1,3}){3}$/.test(endpoint.hostname)
  if (endpoint.username || endpoint.password || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && loopback))) throw invalid()
  const path = endpoint.pathname.replace(/\/+$/, '')
  endpoint.pathname = path.endsWith('/v1/messages') ? path : path.endsWith('/v1') ? `${path}/messages` : `${path}/v1/messages`
  return endpoint.href
}

export function normalizeRoutes(routes) {
  if (!Array.isArray(routes)) throw new TypeError('Messages relay routes must be an array')
  const providers = new Set()
  return routes.map(route => {
    fields(route, ['id', 'name', 'baseURL', 'apiKeyRef', 'models', 'promptCaching'], 'route')
    if (typeof route.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(route.id)) throw new TypeError('Invalid Messages relay route id')
    const provider = `tml-relay-${route.id}`
    if (providers.has(provider)) throw new TypeError('Duplicate Messages relay route id')
    providers.add(provider)
    if (typeof route.apiKeyRef !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(route.apiKeyRef)) throw new TypeError('Messages relay requires an explicit API key reference')
    if (route.name !== undefined && !text(route.name)) throw new TypeError('Invalid Messages relay route name')
    if (route.promptCaching !== undefined && typeof route.promptCaching !== 'boolean') throw new TypeError('Messages relay promptCaching must be boolean')
    if (!Array.isArray(route.models) || route.models.length === 0) throw new TypeError('Messages relay requires a non-empty model list')
    const models = new Map()
    for (const model of route.models) {
      fields(model, ['id', 'name', 'image', 'contextWindow', 'maxTokens'], 'model')
      if (!text(model.id) || models.has(model.id) || (model.name !== undefined && !text(model.name))
        || (model.image !== undefined && typeof model.image !== 'boolean')
        || (model.contextWindow !== undefined && !positive(model.contextWindow))
        || (model.maxTokens !== undefined && !positive(model.maxTokens))) {
        throw new TypeError('Invalid or duplicate Messages relay model')
      }
      const { id, name = id, image = false, contextWindow, maxTokens } = model
      models.set(id, { id, name, image, contextWindow, maxTokens })
    }
    return { provider, name: route.name ?? provider, endpoint: messagesUrl(route.baseURL), apiKeyRef: route.apiKeyRef, models, promptCaching: route.promptCaching === true }
  })
}
