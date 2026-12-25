# DSH-The-Model-List · Model picker for DeepSeek Harness

[简体中文](../README.md) · [GitHub](https://github.com/TZYCeng/DSH-The-Model-List) · [Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) · [DSH Plugin](https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list)

**Find a model first, then choose a provider.** Search across providers by model family, keep your everyday models in the chat menu, and leave the rest of your catalog intact.

## Try it without a model call

1. In DeepSeek Harness, open **Plugins → Add plugin** and enter `dsh-the-model-list`. Restart DSH and refresh the page. Requires DSH `0.3.0-rc.1` or later.
2. Open **Settings → Models → Model directory**. Pin a favorite model, then hide one you rarely use. Hiding a model does not delete it, revoke access, or change an active conversation.
3. Click the model name below the chat input, open **Models by family**, and search for a family such as `GPT`. Compare provider names before selecting a route. The original provider picker remains available.

![Model picker showing the same model on different providers](family-results.png)

If the picker saved you a few clicks, [star the repository on GitHub](https://github.com/TZYCeng/DSH-The-Model-List) to find it again.

## Before changing provider settings

- **Check the source.** Catalog data is a reference, not proof that your account or endpoint accepts a feature. The active adapter determines the choices you can use in a conversation.
- **Keep a backup.** Use **CSV backup & migration** before writing. The regular CSV report is not a restorable backup. Backups exclude API keys and endpoints.
- **Preview first.** A local label does not change the provider. Online verification can consume search quota and model tokens. Verification and bulk updates are not limited to the current filter.
- **Model tools** also manages subagent route notes and, on supported DSH versions, the shared auxiliary model. Notes do not grant access to additional models.

[Report an issue](https://github.com/TZYCeng/DSH-The-Model-List/issues) with the plugin version, DSH version and steps to reproduce. Remove credentials and private endpoints from screenshots.

Project code uses [MITNC-1.0](../LICENSE) from 3.2.2 onward. The response compatibility component retains its [third-party MIT notice](../lib/response-compat/LICENSE).
