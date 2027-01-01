<img align="right" src="../icon.png" width="88" height="88" alt="Model List" />

# DSH-The-Model-List · Model picker for DeepSeek Harness

[简体中文](../README.md) · [GitHub](https://github.com/TZYCeng/DSH-The-Model-List) · [Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) · [DSH Plugin](https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list)

Pin the models you use, hide the ones you do not, and compare providers for the same model with the optional family picker.

[Quick start](#quick-start) · [Install and upgrade](#install-and-upgrade) · [Advisor and media](#advisor-and-media) · [Manage models](#manage-models) · [FAQ](#faq) · [License](#license)

## Quick start

1. In DeepSeek Harness, open **Plugins → Add plugin** and enter `dsh-the-model-list`. Restart DSH and refresh the page. Requires DSH `0.3.0-rc.1` or later.
2. Open **Settings → Models → Model directory**. Pin a favorite model, then hide one you rarely use. Hiding a model does not delete it, revoke access, or change an active conversation.
3. Reopen the model menu below the chat input. To restore an entry, filter the directory by hidden models. None of these steps calls a model.

<details>
<summary>Screenshots: visibility, family search and manual edits</summary>

![Filter by visibility](visibility-filter.png)

![Compare routes with family grouping installed](family-results.png)

![Edit capability labels and context](manual-edit.png)

</details>

## Install and upgrade

**Settings → Models** has four tabs: **Providers**, **Model directory**, **Model tools**, and **Feature modules**. Find the version and GitHub links below the providers.

| Included in 3.5.0 | Purpose | Optional module | Release asset |
| --- | --- | --- | --- |
| Model directory | Organize, sync and export; required | Model family grouping | `family-picker-3.5.0.json` |
| Capability verification | Compare evidence for a model | Subagent models and notes | `subagent-descriptions-3.5.0.json` |
| Bulk reasoning levels | Preview updates; requires verification | Command instructions | `command-mode-3.5.0.json` |
| Default auxiliary model | Configure the DSH auxiliary slot | Advisor mode | `advisor-mode-3.5.0.json` |
| Response compatibility | Parse marked reasoning and envelopes | Native media | `native-media-3.5.0.json` |

In **Feature modules**, download the module or choose **Install from file** and select its matching JSON from [v3.5.0](https://github.com/TZYCeng/DSH-The-Model-List/releases/tag/v3.5.0). The app checks the file against the installed version. A guide, source archive or main package is not a module.

An upgrade does not install code based on old switches. Explicitly disabled or removed built-ins, subagent notes and command preferences are preserved. Reinstall any optional pack that fails the new version check. Family grouping can switch live. Follow reload prompts for host modules, then refresh the page. Disabling leaves the package installed; uninstalling removes it.

## Advisor and media

**Advisor mode.** Open the chat model menu, select **Advisor mode**, choose an advisor route and confirm sharing for the current active session. This does not change the main model. The read-only advisor works on demand, every 1–100 assistant steps (default 10), or every 30–3600 seconds of active work (default 240). Reviews start with the next user message. Extra calls may cost money. The advisor receives the question, filtered excerpts of the current task and visible progress, and tool categories and outcome counts, not raw tool output, hidden reasoning, attachments or an entire transcript. Some inputs are skipped for privacy. Disable or revoke consent in the menu. The trigger design is inspired by [MiniMax Code](https://github.com/MiniMax-AI/minimax-code/tree/v0.9.4/packages/local-runtime-v2/src/application/session). Filtering cannot guarantee that all private information is removed. Do not enable advisor mode for private tasks or if you cannot share the task with the selected advisor provider.

**Native audio and video.** Attach WAV, MP3, MP4 or WebM as ordinary files in your main chat. Only accepted files from the current submission are eligible. Original bytes are sent to the selected model, without transcription or a third-party relay. Limit: 10 MiB each, 15 MiB total, up to 16 files. Requires a compatible endpoint and model on the built-in DSH 0.4.0-rc.2 PiAiAdapter for OpenAI Chat (input_audio / video_url) or Gemini (inlineData). This bridge depends on adapter internals. It does not change provider settings or the plugin’s Messages provider. Media may incur provider charges. Video support varies across OpenAI-compatible endpoints. A path in a prompt, a previous attachment or a tool result does not cause an upload. Verify compatibility again after DSH upgrades.

## Manage models

**Model tools → Model pickers → Manage DSH model lists** applies your visibility and sorting choices to chat, subagent candidates and remote pickers that use the DSH catalog. Turn it off to restore native choices. Your full directory, saved subagent settings and model permissions remain intact.

With family grouping installed, search by model ID, family or provider. Use ↑/↓ to move, Enter to choose and Esc to return. The built-in provider view remains available.

- **Sync models.** The provider dropdown above the filters defaults to all eligible providers. Choose **Sync all**, review the provider list and confirm once for the batch. For a single provider, select it and click **Sync models** to update it directly. Model filters do not limit sync. Only supported DSH custom providers are included, not built-in accounts or OFM.
- **Show all or hide all.** The buttons apply to the entire directory or just the matching routes when filters are set. Check the affected routes before confirming. Collapsing a group does not change the scope. Each provider counts separately, even for the same model. The buttons beside a provider heading apply to that provider alone, including rows hidden by filters.
- **Export models CSV.** Download a report of model visibility and capabilities across all providers. The report is for reference only. Backup, restore and import are no longer available. Existing backup files are left untouched.

**Sync changes the provider’s model list.** It adds new models and removes models missing from a complete upstream list. Models that remain keep their settings and relative order. If the request fails, the response is empty or incomplete, or the configuration changes during sync, the plugin skips that provider without clearing its list.

- **Check the source.** Catalog data is a reference, not proof that your account or endpoint accepts a feature. The active adapter determines the choices you can use in a conversation.
- **Preview first.** A local label does not change the provider. Online verification can consume search quota and model tokens. Verification and bulk updates are not limited to the current filter.
- **Model tools** also manages subagent route notes after installing the corresponding module and, on supported DSH versions, the shared auxiliary model. Notes do not grant access to additional models.

Save subagent selections, notes and description switches together. Collapsing the selected list does not disable search or saving. Command instructions are opt-in and do not grant permission to delegate.

## FAQ

**No auxiliary model available?** Verification uses the DSH auxiliary model by default. If it is unavailable, clear the option and choose a checker manually. You can download the read-only verification guide from GitHub on demand or remove the local copy. The guide contains data only; no remote code is installed or executed. The optional verification guide is data, not executable code. It has its own version (3.3.0).

**Why is response compatibility off?** If DSH detects `dsh-cc-relay` or cannot check its status, compatibility starts off unless you explicitly saved a preference. Keep only one response processor enabled.

**What controls a real request?** The active adapter and provider, not a local label. See [setting precedence](SETTINGS-PRIORITY.md) and [Messages routes and caching](MESSAGES.md) (Chinese). The optional media bridge does not change those routes.

[Report an issue](https://github.com/TZYCeng/DSH-The-Model-List/issues) with the plugin version, DSH version and steps to reproduce. Remove credentials and private endpoints from screenshots.

## Development

Use Node.js 24 or later. Run `npm ci`, `npm run build`, `npm test`, `npm run check:client` and `npm run check:packs`. See [release checks](REGRESSION-3.5.md) and the [maintainer guide](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/HANDOVER.md).

## License

Since version 3.2.3, the project has been distributed under [MITNC-1.0](../LICENSE), not standard MIT. The embedded response compatibility core is adapted from [dsh-cc-relay 0.6.1](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355) (main commit `fd282f15ef039e2bcefa39b6b71053f2cd482355`, not a release tag). Its [full MITNC-1.0 terms](../lib/response-compat/LICENSE), including exclusions and redistribution restrictions, apply to the embedded portion.

The embedded stream adapter supports fragmented JSON, SSE and Codex records while retaining cancellation and size limits. It adds no standalone plugin or telemetry. JSON tool calls are observational by default. Enabling `allowJsonToolCalls` permits conversion only for complete calls matching an unambiguous tool declaration and its supported argument constraints. Native tool events pass through unchanged.
