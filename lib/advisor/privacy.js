// Positive selection: no history, helper messages, metadata, tool inputs, result
// bodies, attachments or reasoning enter the excerpt builder. Reject a whole
// passage on risk, including risks found *after* the portion we would keep.
const privateTerms = /(?:密码|口令|令牌|凭[据证]|密[钥鑰]|私[钥鑰]|敏感|隐私|机密|保密|身份证|手机[号码]|银行卡|验证码|账号|登录信息|住址|个人信息|内网|secret|password|passphrase|passwd|private[ _-]?key|api[ _-]?key|cookie|bearer|credential|authorization|auth[ _-]?key|token|confidential|personal data|private data|\.env\b|\b(?:ssn|otp|pin|pwd)\b)/iu
const noSharing = /(?:禁止|不|无需|别|切勿|严禁|拒绝|避免|勿|关闭|限制|仅限|无权).{0,64}(?:分享|公开|发[送出给]|外[发传泄网部]|上传|顾问|咨询|第三方|联网|披露|传输|共享|转发|传播|调用|离开|出本机|传给|advisor)|(?:仅|只).{0,12}(?:本地|内部|本机|离线)|(?:本地|本机|内部|离线).{0,8}(?:限定|使用|处理|执行|模式)|私密|非公开|local[ -]only|offline|keep.{0,20}(?:local|private|internal)|(?:no\b|not\b|without|don['’]?t|never|avoid|forbid|disable|cannot|mustn['’]t).{0,80}(?:shar|consult|send|upload|transmit|advis[oe]r|external|third.party|disclos|forward|network|publish|outbound|remote|leave|internet|cloud)/iu
const nonPublic = /(?:chain.of.thought|hidden reasoning|(?:^|\s)(?:thinking|reasoning|analysis|developer|system|assistant|tool)\s*:|思维链|内部推理|隐藏思考|推理过程|禁止外发|\[\/?think\])/iu
const structured = /[\p{Cf}\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f@<>\\{}=]|`{3}|\b(?:https?|ftp|file|data):|(?:^|\s)[/~][\w.]+\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\d[ ()+.-]*){7}|[\w+/-]{24,}|\b[\w.-]+\.(?:com|net|org|io|cn|dev|internal)\b|\b(?:stack trace|tool result|system prompt|traceback)\b|系统提示词|工具原文|调用堆栈/iu

export function excerpt(text, limit, maximum = 4096) {
  if (typeof text !== 'string' || text.length > maximum) return null
  const value = text.normalize('NFKC').replace(/\s+/gu, ' ').trim()
  if (value.length > maximum || structured.test(value) || privateTerms.test(value) || nonPublic.test(value) ||
      noSharing.test(value) || privateTerms.test(value.replace(/\s/gu, ''))) return null
  return value.length > limit ? `${value.slice(0, limit).toWellFormed()}…` : value
}

// The caller has already checked message.role and source.kind. Inspect only
// visible text blocks. A mixed human message is not safe to interpret out of context.
export function visibleText(message, human) {
  if (!Array.isArray(message.content) || message.content.length > 64) return null
  let value = ''
  for (const block of message.content) {
    if (block.type !== 'text') {
      if (human) return null
      continue
    }
    if (typeof block.text !== 'string' || value.length + block.text.length > 4096) return null
    value += block.text
  }
  return excerpt(value, human ? 640 : 420)
}

export function category(name) {
  switch (name) {
    case 'read': case 'read_image': case 'grep': case 'glob': return 'inspection'
    case 'write': case 'edit': return 'change'
    case 'pwsh': case 'bash': case 'terminal_send': return 'command'
    case 'web_fetch': case 'web_search': return 'research'
    default: return 'other'
  }
}
