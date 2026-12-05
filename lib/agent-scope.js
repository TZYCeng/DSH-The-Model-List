export function isMainAgent(agent) {
  const header = agent?.session?.header
  // A session fork can still lead its own agent tree.
  return header != null && header.origin !== 'subagent' && (header.delegationDepth ?? 0) === 0
}
