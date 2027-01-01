# DSH-The-Model-List · Model picker for DeepSeek Harness

[简体中文](../README.md) · [GitHub](https://github.com/TZYCeng/DSH-The-Model-List) · [Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) · [DSH Plugin](https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list)

**Find a model first, then choose a provider.** Search across providers by model family, keep your everyday models in the chat menu, and leave the rest of your catalog intact.

## Try it without a model call

1. In DeepSeek Harness, open **Plugins → Add plugin** and enter `dsh-the-model-list`. Restart DSH and refresh the page. Requires DSH `0.3.0-rc.1` or later.
2. Open **Settings → Models → Model directory**. Pin a favorite model, then hide one you rarely use. Hiding a model does not delete it, revoke access, or change an active conversation.
3. Click the model name below the chat input, open **Models by family**, and search for a family such as `GPT`. Compare provider names before selecting a route. The original provider picker remains available.

![Model picker showing the same model on different providers](family-results.png)

If the picker saved you a few clicks, [star the repository on GitHub](https://github.com/TZYCeng/DSH-The-Model-List) to find it again.

## Manage models

**Settings → Models** has four tabs: **Providers**, **Model directory**, **Model tools**, and **Feature modules**. Find the version and GitHub links below the providers.

**Model tools → Model pickers → Manage DSH model lists** applies your visibility and sorting choices to chat, subagent candidates and remote pickers that use the DSH catalog. Turn it off to restore native choices. Your full directory, saved subagent settings and model permissions remain intact.

In **Model directory**:

- **Sync models.** The provider dropdown above the filters defaults to all eligible providers. Choose **Sync all**, review the provider list and confirm once for the batch. For a single provider, select it and click **Sync models** to update it directly. Model filters do not limit sync. Only supported DSH custom providers are included, not built-in accounts or OFM.
- **Show all or hide all.** The buttons apply to the entire directory or just the matching routes when filters are set. Check the affected routes before confirming. Collapsing a group does not change the scope. Each provider counts separately, even for the same model.
- **Export models CSV.** Download a report of model visibility and capabilities across all providers. The report is for reference only. Backup, restore and import are no longer available. Existing backup files are left untouched.

**Sync changes the provider’s model list.** It adds new models and removes models missing from a complete upstream list. Models that remain keep their settings and relative order. If the request fails, the response is empty or incomplete, or the configuration changes during sync, the plugin skips that provider without clearing its list.

**Model tools** and **Feature modules** share two groups: **Models and checks** and **Agents and commands**. The model directory is required. Optional modules can be disabled or uninstalled and reinstalled from their row. Bundled code stays on disk. Enabling a module restores its prerequisites; disabling or removing one affects its dependents. Reload the plugin or restart DSH when prompted. **Response compatibility** has a switch only. By default, it is on unless DSH’s plugin manager finds `dsh-cc-relay` installed or the check fails. You can still switch it on or off. Your choice is saved, takes effect on the next response and does not change the other plugin. To avoid processing responses twice, keep only one of them enabled.

Verification uses the DSH auxiliary model by default. If it is unavailable, clear the option and choose a checker manually. You can download the read-only verification guide from GitHub on demand or remove the local copy. The guide contains data only; no remote code is installed or executed.

## Before changing provider settings

- **Check the source.** Catalog data is a reference, not proof that your account or endpoint accepts a feature. The active adapter determines the choices you can use in a conversation.
- **Preview first.** A local label does not change the provider. Online verification can consume search quota and model tokens. Verification and bulk updates are not limited to the current filter.
- **Model tools** also manages subagent route notes and, on supported DSH versions, the shared auxiliary model. Notes do not grant access to additional models.

[Report an issue](https://github.com/TZYCeng/DSH-The-Model-List/issues) with the plugin version, DSH version and steps to reproduce. Remove credentials and private endpoints from screenshots.

Version 3.2.3 is distributed under [MITNC-1.0](../LICENSE), not standard MIT. The embedded response compatibility core is adapted from [dsh-cc-relay 0.6.1](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355) (main commit `fd282f15ef039e2bcefa39b6b71053f2cd482355`, not a release tag). Its [full MITNC-1.0 terms](../lib/response-compat/LICENSE), including exclusions and redistribution restrictions, apply to the embedded portion.

The embedded stream adapter supports fragmented JSON, SSE and Codex records while retaining cancellation and size limits. It adds no standalone plugin or telemetry. JSON tool calls are observational by default. Enabling `allowJsonToolCalls` permits conversion only for complete calls matching an unambiguous tool declaration and its supported argument constraints. Native tool events pass through unchanged.
