import { AUXILIARY_CARD } from './css.mjs'

/**
 * Wallpaper Engine 1.5.2 sets data-we-adapter in the main client and removes it
 * during disposal. The marker is independent of the wallpaper and glass toggles.
 * The settings dialog owns its background in either mode.
 */
export const WALLPAPER_MODELS_CSS = `
@scope (body[data-we-adapter] [data-slot="settings.section"] :has(> [data-slot="settings.models.footer"] .mvp_modelNav)) {
  :scope {
    --mvp-tools-gap: 12px;
    --mvp-we-accent: var(--we-accent-src, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)));
    /* The ordinary card token stays solid when wallpaper makes bg-base transparent. */
    --mvp-we-tone: var(--dsw-alias-card-fill, var(--dsw-alias-bg-layer-1));
    --mvp-we-card: rgb(from var(--mvp-we-tone) r g b / 1);
    --mvp-we-inset: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, var(--mvp-we-card));
    --mvp-we-control: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, var(--mvp-we-card));
    --mvp-we-track: color-mix(in srgb, var(--dsw-alias-label-primary) 11%, var(--mvp-we-card));
    --mvp-we-edge: color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent);
    --mvp-we-rim: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
    --mvp-we-hover: color-mix(in srgb, var(--dsw-alias-label-primary) 13%, var(--mvp-we-card));
    --dsw-alias-settings-card-fill: var(--mvp-we-card);
    --dsw-alias-settings-card-stroke: var(--mvp-we-edge);
    --dsw-alias-bg-module-platform: var(--mvp-we-inset);
  }

  :scope:where(body[data-ds-dark-theme] *) {
    --mvp-we-card: oklch(from var(--mvp-we-tone) calc(l * .82) c h / 1);
  }

  :scope > h2, :scope > div:first-child:has(> h2) > h2 {
    padding-block-end: 10px;
    border-block-end: 1px solid var(--mvp-we-edge);
    font-weight: 650;
  }

  /* Native provider rows and the add form use the overridden DSH tokens. */
  :scope > ul > li,
  :scope > ul + div > div:has(> div),
  :scope > ${AUXILIARY_CARD},
  .mvp_page .mvp_card,
  .mvp_page .mvp_support.mvp_supportAbout {
    border: 1px solid var(--mvp-we-edge);
    border-radius: 12px;
    box-shadow: inset 0 1px 0 var(--mvp-we-rim);
  }

  :scope > ul + div > div > button {
    background-color: var(--mvp-we-card);
    border-color: var(--mvp-we-edge);
    border-radius: 10px;
  }

  :scope > ul + div > div > button:hover:not(:disabled) {
    background-color: var(--mvp-we-inset);
  }

  :scope > ul > li > div:first-child > span > button {
    background-color: var(--mvp-we-control);
    border-radius: 7px;
  }

  :scope > ul > li > div:first-child > span > button:hover:not(:disabled) {
    background-color: var(--mvp-we-hover);
  }

  :scope > [data-slot="settings.models.footer"] .mvp_modelNav {
    background-color: var(--mvp-we-track);
    border-color: var(--mvp-we-edge);
    border-radius: 10px;
    box-shadow: inset 0 1px 0 var(--mvp-we-rim);
  }

  .mvp_modelNav > button {
    flex: 1 1 0;
    padding-inline: 8px;
    border-radius: 7px;
    overflow-wrap: anywhere;
  }

  .mvp_modelNav > button[aria-pressed="true"] {
    background-color: color-mix(in srgb, var(--mvp-we-accent) 19%, var(--mvp-we-track));
    border-color: color-mix(in srgb, var(--mvp-we-accent) 72%, var(--mvp-we-edge));
    color: var(--dsw-alias-label-primary);
    font-weight: 650;
    box-shadow: inset 0 1px 0 var(--mvp-we-rim);
  }

  .mvp_modelNav > button:not([aria-pressed="true"]):hover {
    background-color: var(--mvp-we-hover);
  }

  .mvp_page .mvp_directory .mvp_head {
    padding-block-end: 10px;
    border-block-end: 1px solid var(--mvp-we-edge);
  }

  .mvp_page .mvp_groupHead {
    margin-block-start: 8px;
    padding: 6px 8px;
    background-color: var(--mvp-we-inset);
    border-block-end: 0;
    border-radius: 8px;
  }

  :scope > ${AUXILIARY_CARD} > div:first-child > h3::before,
  .mvp_page :is(.mvp_title, .mvp_cardTitle, .mvp_checkerTitle, .mvp_sad_head > strong)::before {
    content: "";
    display: inline-block;
    inline-size: 3px;
    block-size: .85em;
    margin-inline-end: 7px;
    border-radius: 999px;
    background-color: var(--mvp-we-accent);
    vertical-align: -.05em;
  }

  .mvp_page :is(.mvp_editor, .mvp_facts) {
    background-color: var(--mvp-we-inset);
    border-color: var(--mvp-we-edge);
  }

  :scope > ${AUXILIARY_CARD} button[aria-haspopup="menu"]:not(:hover),
  .mvp_page :is(.mvp_searchInput, .mvp_select, .mvp_number, .mvp_contextSelect, .mvp_sad_input, .mvp_button:not(.mvp_button--quiet)) {
    background-color: var(--mvp-we-control);
  }

  .mvp_page .mvp_button:not(.mvp_button--quiet):hover:not(:disabled) {
    background-color: var(--mvp-we-hover);
  }

  .mvp_page .mvp_dialog {
    background-color: var(--mvp-we-card);
    border-color: var(--mvp-we-edge);
  }

  .mvp_page .mvp_switch[aria-checked="true"] {
    background-color: color-mix(in srgb, var(--mvp-we-accent) 42%, var(--mvp-we-control));
  }

  .mvp_page .mvp_switch[aria-checked="true"] .mvp_thumb {
    background-color: var(--dsw-alias-label-primary);
  }
}
`
