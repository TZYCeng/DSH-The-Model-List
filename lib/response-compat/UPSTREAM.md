# Third-party source

- Project: [Mys12word/dsh-cc-relay](https://github.com/Mys12word/dsh-cc-relay)
- Tag: `v0.4.0`
- Commit: [`8704f2f705a3d88a0c0d86f8067342e02e465e26`](https://github.com/Mys12word/dsh-cc-relay/tree/8704f2f705a3d88a0c0d86f8067342e02e465e26)
- Tag commit author: Mysword. Copyright: 2026 dsh-cc-relay contributors.
- The pinned upstream [LICENSE](LICENSE) applies to the retained code.

`tagged-text.js` is copied from upstream `lib/tagged-text.js`. `structured.js` is adapted from upstream `lib/structured.js` for Claude Code stream-json, Anthropic Messages, OpenAI Chat Completions, and OpenAI Responses envelopes. External tool requests become text observations. The integration keeps the provider as the owner of native tool calls and the outer stream as the owner of usage. Host integration and buffering are local, with no runtime dependency on the upstream package.
