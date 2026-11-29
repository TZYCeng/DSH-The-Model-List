# Messages 线路与缓存验证

标准 Messages 线路由 `the-model-list-relay` 挂载。安装后它的 `routes` 默认为空。需要时，在 DSH 插件配置中为该行加入下列配置，并按宿主提示应用。`apiKeyRef` 是 DSH 凭据引用，例如已经配置的环境变量名。模型会显示在 `tml-relay-` 开头的提供商下。

```yaml
routes:
  - id: anthropic
    name: Anthropic Messages
    baseURL: https://api.anthropic.com
    apiKeyRef: ANTHROPIC_API_KEY
    promptCaching: true
    models:
      - id: claude-sonnet-4-6
        name: Claude Sonnet 4.6
        contextWindow: 200000
        maxTokens: 8192
        image: true
```

`baseURL` 可以包含服务要求的路径前缀。普通 API 线路需要该供应商允许的 API 凭据。仅限 Claude Code 客户端的线路请通过供应商支持的入口使用。

## 缓存命中率

缓存由上游执行。比较同一模型、同一线路的两次请求。保持工具定义、系统指令与历史前缀相同，在后续请求追加新消息。首轮可产生缓存写入，后续应看 `cache_read_input_tokens`。按 Anthropic Messages 返回值计算，读取占比为 `cache_read_input_tokens / (input_tokens + cache_creation_input_tokens + cache_read_input_tokens)`。只有上游报告相应计数时才用该式比较。首次写入、缓存过期、前缀变化、短于模型最小缓存长度和代理剥离缓存标记都会影响结果。

响应兼容行处理已有线路的输出，标准 Messages 线路负责自己的请求缓存配置。现有线路如需缓存调整，应检查其提供商协议、转发行为和用量字段。验证过程中只需要分享脱敏后的三个计数、模型和线路所用协议。

参考 [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) 与 [Anthropic streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)。