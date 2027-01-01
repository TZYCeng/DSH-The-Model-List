<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/icon-180.png" width="88" height="88" alt="" />
</p>

<h1 align="center">DSH-The-Model-List · Model List</h1>

<p align="center">
  Pin your everyday models and hide the ones you rarely use.<br />
  Compare providers for the same model with the <a href="#modules">optional family picker</a>.
</p>

<p align="center">
  <a href="https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml"><img src="https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main" /></a>
  <a href="https://registry.npmjs.org/dsh-the-model-list/latest"><img src="https://img.shields.io/npm/v/dsh-the-model-list?color=cb3837" alt="npm · latest" /></a>
  <a href="https://api.npmjs.org/downloads/point/last-month/dsh-the-model-list"><img src="https://img.shields.io/npm/dm/dsh-the-model-list?label=npm%20downloads" alt="npm · monthly downloads" /></a>
  <br />
  <a href="../package.json"><img src="https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.1-2563eb" alt="DSH ≥ 0.3.0-rc.1" /></a>
  <a href="../package.json"><img src="https://img.shields.io/node/v/dsh-the-model-list" alt="Node.js ≥ 24" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MITNC--1.0-8250df" alt="License · MITNC-1.0" /></a>
  <a href="https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list"><img src="https://dsh-plugin.org/badges/listed.svg" alt="Listed on DSH Plugin" /></a>
</p>

<p align="center">
  <a href="../README.md">简体中文</a> · <strong>English</strong>
  · <a href="https://github.com/TZYCeng/DSH-The-Model-List/releases">Releases</a>
  · <a href="https://github.com/TZYCeng/DSH-The-Model-List/issues">Report an issue</a>
</p>

[Quick start](#quick-start) · [Organize](#organize) · [Modules](#modules) · [Verification](#verification) · [Advisor and media](#advisor-and-media) · [FAQ](#faq) · [License](#license)

## Quick start

In DeepSeek Harness, open **Plugins → Add plugin** and paste this package name. You need DSH `0.3.0-rc.1` or later.

```text
dsh-the-model-list
```

Restart DSH after installing or updating, then refresh the page. Try this reversible change:

1. **Pin a model.** Open **Settings → Models → Model directory**. Search for a model you use often and click the arrow with a bar next to it.
2. **Hide a model.** Hide one you rarely use. Open the model menu below the chat input. The pinned model should be near the top and the hidden one should be gone. [Menu unchanged?](#faq)
3. **Bring it back.** Return to the directory, filter by **Hidden**, then set the model to visible again.

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/visibility-filter.png" width="725" alt="Use the visibility filter in the directory to find a hidden model" />
</p>

> 💡 Organizing the menu makes no model calls. Hiding a model removes it from candidate lists without deleting it, revoking access or changing an active conversation.

## Organize

Under **Settings → Models**, use **Providers** to configure routes, **Model directory** to organize the menu, **Model tools** to check capabilities and **Feature modules** to manage optional features.

### Put daily choices first

Click the star to favorite a model. **Pinned models come first, then favorites.** Within the same provider and priority, drag the handle or press `Alt` + `↑` / `↓` to reorder.

Filter by family, type, image input, reasoning, visibility or context range. Filtering leaves collapsed providers closed. Image generation, video generation, audio and embedding models are hidden by default. You can show them individually.

### Check the scope before a bulk change

| Where you click | What Show all / Hide all affects |
| :--- | :--- |
| Top of the directory | Filter matches, or the whole directory if no filter is active. |
| Next to a provider name | Every model from that provider, **including those outside the filter**. |

Collapsing a group does not narrow the scope. The same model on two providers counts twice. Review the routes and count before confirming. If the request is too large, narrow the filter and use the top buttons in smaller batches.

<details>
<summary>Should I sync models or export a CSV?</summary>

**Export models CSV** downloads a report across all providers, including visibility, type, context and capabilities. It cannot be imported or used to restore settings.

**Sync changes the provider’s model list** regardless of directory filters. To tidy up the chat menu, use visibility instead.

- Select one provider above the filters and click **Sync models** to run immediately. The default is all eligible providers. **Sync all** lets you review the list before confirming.
- Only eligible native custom DSH providers are supported, not built-in accounts or OFM. Sync adds new models, removes ones absent from a complete upstream list, and preserves the settings and relative order of surviving models.
- A provider is skipped if retrieval fails, the list is empty or incomplete, or its configuration changes during sync.

</details>

## Modules

You need **no optional downloads** to organize the menu. The main package includes the required model directory, capability verification, bulk reasoning levels, default auxiliary model settings and response compatibility. Bulk reasoning changes require verification.

### 🔎 Choose a provider for the same model

1. Open **Settings → Models → Feature modules**. Find **Model family grouping**, download and install it, then check that it is enabled.
2. Click the model name below the chat input and open the family picker. Search by model ID, family or provider.
3. Select a family to compare routes. Use `↑` / `↓` to move, `Enter` to select and `Esc` to go back. The native **Model** entry still lets you choose by provider.

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/family-results.png" width="480" alt="Routes for one model family, grouped for comparison across providers" />
</p>

### Offline installation and upgrades

Check the installed plugin version at the bottom of **Providers**. Open the **matching version** in [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases), download the individual JSON and choose **Install from file** in the module. Do not select the main package, an archive or the verification guide.

| Module | File prefix |
| :--- | :--- |
| Model family grouping | `family-picker` |
| Subagent models and notes | `subagent-descriptions` |
| Command instructions | `command-mode` |
| Advisor mode | `advisor-mode` |
| Native audio and video | `native-media` |

Names follow the pattern `prefix-version.json`. For example, **3.5.0** uses `family-picker-3.5.0.json`. Match your installation, not the main branch: the repository may be ahead of published packages.

- **Upgrading:** Old switches do not download code. Explicitly disabled or removed features, subagent notes and command preferences are preserved. If an existing module fails the new checks, install the matching file directly.
- **Activation:** Family grouping switches live. For modules with host code, follow the reload or restart prompt, then refresh the page. Disabling keeps the files. Uninstalling removes the module.

<details>
<summary>Choose models for subagents and enable command instructions</summary>

Install **Subagent models and notes**, then find it under **Model tools**. Use **+** to search and add, **×** to remove. Click **Save** to submit selections, task notes and both description switches.

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/subagent-models.png" width="711" alt="Select models for subagents and describe the tasks they suit" />
</p>

The chevron by the count only collapses the selected list. Search and save remain available. DSH 0.4 reads permissions on the next call; older versions may require a new session. Native permissions and plugin notes save separately. Follow any partial-save warning.

**Command instructions** is a separate module, off by default. It prompts the lead agent to plan, delegate and review without adding tools to the current preset.

</details>

## Verification

Labels are reference data. Check the source of each field: the current adapter determines which levels are selectable in chat. A catalog entry does not guarantee access on your account or endpoint.

- **Save locally** changes directory labels only.
- **Write to provider** attempts to modify the actual configuration and reads it back. Clearing a local label does not undo a write.

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/manual-edit.png" width="657" alt="Edit model capabilities and context before saving locally or writing to the provider" />
</p>

<details>
<summary>Verify with an auxiliary model, preview bulk edits and replace existing values</summary>

In **Model tools**, check public catalogs alone, use a verifier for gaps or have the verifier search online. Online checks may use search quota and model tokens. **Directory filters do not limit verification or bulk fill.**

1. Verification uses the DSH auxiliary model by default. If unavailable, clear that option and select a verifier manually. Where supported, DSH saves the default auxiliary model and reasoning level. Individual plugins can still override them per task.
2. Start with the preview enabled. After confirming bulk fill, remove models, input types or levels from the preview plan and adjust context before writing. Normal mode fills gaps only from exact or alias matches.
3. Without preview, enabling bulk fill authorizes automatic writes from the plan and later checks. Disabling it does not retract requests already sent.
4. Full replacement requires a full recheck and uses only fresh evidence for writable fields. It skips manually labeled models and recognized official, subscription and protected routes.

The optional verification guide is data only. Download or remove it independently of the plugin version. See [settings precedence](SETTINGS-PRIORITY.md).

</details>

## Advisor and media

> 🔒 Both modules are optional and may incur charges. The advisor receives filtered task content. Media sends original files to the current model provider. Do not share anything you are not allowed to send.

### Ask another model to review

In an active main session, click the **model name below the chat input → Advisor mode**. Choose a provider and model and confirm sharing for this session. If the session is inactive, send an ordinary message first. Reviews start with the next message after consent. The advisor cannot run tools and does not replace the main model.

- **On demand:** the main model can ask when needed, not necessarily on every turn.
- **By step:** every 10 assistant steps by default, configurable from 1 to 100. Reviews wait for outstanding tool results.
- **By time:** every 240 seconds by default, configurable from 30 to 3600 seconds. Only new progress triggers a background review. Results reach the main model at a later suitable step.

**Skip one turn (3.5.1 and later):** start your message with `[no-advisor]` or `/no-advisor`. Existing consent resumes on the next turn. On earlier versions, turn off the advisor first.

<details>
<summary>What is shared? How do I stop sharing?</summary>

The advisor receives the question, filtered excerpts of this turn’s task and visible progress, tool categories and outcome counts. It does not receive the full history, raw tool output, attachments or hidden reasoning. Attachments, a refusal to share or unsafe inputs may prevent a review. **Filtering cannot guarantee that all private information is removed.**

Turning off the advisor, disabling the module or releasing the session requires fresh consent next time. The triggers draw on [MiniMax Code v0.9.4](https://github.com/MiniMax-AI/minimax-code/tree/v0.9.4/packages/local-runtime-v2/src/application/session), independently implemented with DSH tools and session events. No specific provider is required.

</details>

### Send audio or video

Enable **Native audio and video** and reload as prompted. Attach WAV, MP3, MP4 or WebM from the usual attachment button in the main chat. Limit: **10 MiB per file**, **15 MiB per batch**, up to **16 files**.

Only attachments submitted manually and accepted by the host on this turn are sent. The module does not read paths from text, history, subagent messages or tool output. It sends originals without transcription or frame extraction. Support targets OpenAI Chat-compatible and Gemini routes via the built-in PiAiAdapter of DSH `0.4.0-rc.2`, not this plugin’s Messages route. Check support after host upgrades and on each endpoint, especially for video.

## FAQ

**Why is a hidden model still in the directory?** The directory keeps all models so you can restore them. If the chat menu did not change, check **Model tools → Model pickers → Manage DSH model lists**. On by default, this applies visibility and order to chat, subagent choices and remote clients using the DSH shared catalog. Turn it off for native lists.

**A switch shows an unknown state. What now?** Reload the state as prompted before trying again. If file cleanup failed during removal, retry the uninstall.

**Why is response compatibility off?** On first use it defaults off if DSH detects `dsh-cc-relay` or cannot check it, and on if confirmed absent. Avoid enabling both. This built-in feature can only be toggled. Your choice persists and takes effect on the next response without modifying other plugins.

**Where do I configure a Messages route?** Connect an authorized standard Messages endpoint with optional prompt caching. See [routes and caching](MESSAGES.md).

Still stuck? [Report an issue](https://github.com/TZYCeng/DSH-The-Model-List/issues) with your DSH and plugin versions and reproduction steps. Remove private details first.

## Development

<details>
<summary>Build and check locally · Node.js 24+</summary>

Client sources live in `client-src/`. The host supplies React. Build generates the five JSON files under `dist/feature-packs/` and the main package’s checksum table before bundling `client.js` with esbuild.

```sh
npm ci
npm run build
npm test
npm run check:packs
npm run check:client
```

Development links prefer local modules. Releases ship the five files as matching GitHub assets, not inside the npm package. See the [regression checklist](REGRESSION-3.5.md), [development notes](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/HANDOVER.md) and [earlier releases](https://github.com/TZYCeng/dsh-model-visibility/releases).

</details>

## License

Since 3.2.3, this project’s own code uses the [MIT + NO CLAUDE License (MITNC-1.0)](../LICENSE), identified as `LicenseRef-MITNC-1.0`. Earlier MIT distributions are unaffected.

Response compatibility is based on a [pinned dsh-cc-relay 0.6.1 commit](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355), not a release tag. The embedded portion is subject to its [full MITNC-1.0 terms](../lib/response-compat/LICENSE), including exclusions and redistribution restrictions. This is not standard MIT.

The adapter supports fragmented JSON, SSE and Codex records, retaining streaming, cancellation and size limits without a standalone plugin or telemetry. Structured calls are text by default. Only with `allowJsonToolCalls` enabled can a complete call matching a unique current tool declaration and argument constraints become a tool event. Native tool events pass through unchanged.

<details>
<summary>Core Engineer</summary>

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg" alt="能工智人一号" title="能工智人一号" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg" alt="能工智人二号" title="能工智人二号" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg" alt="Claude Opus 5.5" title="Claude Opus 5.5" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg" alt="DeepSeek V4.1 Flash" title="DeepSeek V4.1 Flash" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg" alt="GPT-6.1 Sol" title="GPT-6.1 Sol" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png" alt="GPT-6.2 Astra" title="GPT-6.2 Astra" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png" alt="GPT-6.2 Sol" title="GPT-6.2 Sol" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg" alt="Kimi K3" title="Kimi K3" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-3astra.png" alt="GPT-6.3 Astra" title="GPT-6.3 Astra" width="96" />
</p>

能工智人一号 · 能工智人二号 · Claude Opus 5.5 · DeepSeek V4.1 Flash · GPT-6.1 Sol · GPT-6.2 Astra · GPT-6.2 Sol · Kimi K3 · GPT-6.3 Astra

</details>
