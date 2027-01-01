# Messages 线路与缓存验证

[使用指南](../README.md) · [设置优先级](SETTINGS-PRIORITY.md)

3.5.0 的 Messages 组件保持独立，默认不添加线路。原生音视频选装包不会改写该组件的请求；开启缓存也不表示模型支持音视频。

## 设置线路

在 DSH 插件配置中编辑 `routes`。每条线路指定唯一的 `id`、显示名 `name` 和 `baseURL`，填写 DSH 管理的引用 `apiKeyRef`，不要在文档、日志或问题报告中粘贴实际值。需要缓存时开启 `promptCaching`，再按宿主提示应用。

`models` 中逐项填写上游支持的 `id`、`name`、`contextWindow`、`maxTokens` 与 `image`。只有实际可用的模型才应加入；不要根据名称猜测上下文或图片支持。

`baseURL` 可以包含服务要求的路径前缀。普通 API 线路需要该供应商允许的 API 凭据。仅限 Claude Code 客户端的线路请通过供应商支持的入口使用。

## 缓存命中率

缓存由上游执行。比较同一模型、同一线路的两次请求。保持工具定义、系统指令与历史前缀相同，在后续请求追加新消息。首轮可产生缓存写入，后续应看 `cache_read_input_tokens`。按 Anthropic Messages 返回值计算，读取占比为 `cache_read_input_tokens / (input_tokens + cache_creation_input_tokens + cache_read_input_tokens)`。只有上游报告相应计数时才用该式比较。首次写入、缓存过期、前缀变化、短于模型最小缓存长度和代理剥离缓存标记都会影响结果。

响应兼容行处理已有线路的输出，标准 Messages 线路负责自己的请求缓存配置。现有线路如需缓存调整，应检查其提供商协议、转发行为和用量字段。验证过程中只需要分享脱敏后的三个计数、模型和线路所用协议。

参考 [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) 与 [Anthropic streaming](https://platform.claude.com/docs/en/build-with-claude/streaming)。
