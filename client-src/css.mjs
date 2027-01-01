/** Native Models layout. The host owns the settings dialog and its background. */
// DSH 0.4 renders its shared default immediately before the footer. The task
// editors on individual plugin pages have data-plugin-models and are unrelated.
export const AUXILIARY_CARD = 'section[aria-label][aria-busy]:not([data-plugin-models]):has(+ [data-slot="settings.models.footer"])'
const auxiliaryError = 'p[role="alert"]:has(+ [data-slot="settings.models.footer"])'

export const MODELS_CSS = `
/* The official Models component renders its provider controls before its footer outlet. */
@scope ([data-slot="settings.section"] :has(> [data-slot="settings.models.footer"] .mvp_modelNav)) {
  :scope { reading-flow: flex-visual; --mvp-tools-gap: 10px; }
  /* DSH 0.3 wraps the heading and each list contribution. Keep the intro on Providers only. */
  :scope > div:first-child:has(> h2),
  :scope > [data-slot="settings.models.footer"],
  :scope > [data-slot="settings.models.footer"] > [data-slot-item]:has(.mvp_modelNav) { display: contents; }
  :scope > h2, :scope > div:first-child:has(> h2) > h2 { order: -2; }
  :scope:has(> [data-slot="settings.models.footer"] .mvp_modelNav[data-mvp-model-view]:not([data-mvp-model-view="providers"])) > :is(p, ul, ul + div),
  :scope:has(.mvp_modelNav[data-mvp-model-view]:not([data-mvp-model-view="providers"])) > div:first-child:has(> h2) > p {
    display: none;
  }
  /* Keep the original React controls, including the save, retry and menu state. */
  :scope:not(:has(.mvp_modelNav[data-mvp-model-view="tools"])) > :is(${AUXILIARY_CARD}, ${auxiliaryError}) {
    display: none;
  }
  :scope:has(> [data-slot="settings.models.footer"] .mvp_modelNav[data-mvp-model-view="tools"]) {
    row-gap: var(--mvp-tools-gap);
    & > [data-slot="settings.models.footer"] .mvp_modelNav { margin-block-start: calc(24px - var(--mvp-tools-gap)); }
    & > [data-slot="settings.models.footer"] .mvp_page { margin-block-start: 0; }
    /* The shared picker relies on the section’s own read-only notice. */
    & > div:first-child:has(> h2) + p:not([role]),
    & > ${auxiliaryError} { display: block; }
  }
  :scope > :is(${AUXILIARY_CARD}, ${auxiliaryError}) {
    box-sizing: border-box;
    min-inline-size: 0;
    padding: 10px 12px;
    border: 1px solid var(--dsw-alias-settings-card-stroke);
    border-radius: var(--dsw-radius-sm, 8px);
    background-color: var(--dsw-alias-settings-card-fill);
  }
  :scope > ${AUXILIARY_CARD} {
    gap: 8px;
    & > div:first-child > h3 { font-size: 13px; font-weight: 600; line-height: 20px; }
    & > div:first-child > p { font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
    & > div:has(button[aria-haspopup="menu"]) { font-size: 13px; line-height: 20px; }
    & button[aria-haspopup="menu"] {
      min-inline-size: 0;
      padding-inline: 8px;
      border: 1px solid var(--dsw-alias-border-l2);
      border-radius: var(--dsw-radius-sm, 6px);
      font-size: 12px;
    }
    & button[aria-haspopup="menu"]:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
  }
  :scope > ${AUXILIARY_CARD} > div:first-child > h3::before,
  .mvp_page :is(.mvp_title, .mvp_cardTitle)::before {
    content: '';
    display: inline-block;
    inline-size: 3px;
    block-size: .85em;
    margin-inline-end: 7px;
    border-radius: 999px;
    background-color: var(--mvp-we-accent, var(--dsw-alias-brand-primary));
    vertical-align: -.05em;
  }
  :scope > [data-slot="settings.models.footer"] .mvp_modelNav {
    order: -1;
    display: grid;
    container: mvp-nav / inline-size;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    background: var(--dsw-alias-settings-card-fill);
    border: 1px solid var(--dsw-alias-settings-card-stroke);
    border-radius: var(--dsw-radius-sm, 8px);
  }
  @container mvp-nav (max-width: 460px) {
    .mvp_modelNav > button { grid-column: span 2; }
  }
  .mvp_modelNav > button {
    overflow-wrap: anywhere;
    min-inline-size: 0;
    min-block-size: 30px;
    padding: 4px 10px;
    border: 1px solid transparent;
    border-radius: var(--dsw-radius-sm, 6px);
    background: transparent;
    color: var(--dsw-alias-label-secondary);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .mvp_modelNav > button:hover { background: var(--dsw-alias-interactive-bg-hover); }
  .mvp_modelNav > button[aria-pressed="true"] {
    border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent);
    background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
    color: var(--dsw-alias-label-primary);
  }
  .mvp_providerFooter {
    display: grid;
    justify-items: start;
    min-inline-size: 0;
    gap: 3px;
    padding-block: 8px;
    color: var(--dsw-alias-label-secondary);
    font-size: 12px;
    line-height: 18px;
    overflow-wrap: anywhere;
  }
  .mvp_providerFooter a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
  .mvp_providerFooter a:hover { color: var(--dsw-alias-brand-primary); }
  .mvp_modelNav > button:focus-visible, .mvp_providerFooter a:focus-visible {
    outline: 2px solid var(--dsw-alias-brand-primary);
    outline-offset: 1px;
  }
}
`

export const CSS = `
/* ---------------------------------------------------------------- shell */
:scope{box-sizing:border-box;min-inline-size:0;display:grid;gap:8px;margin-block-start:6px;container:mvp-catalog / inline-size;--mvp-card-fill:var(--dsw-alias-settings-card-fill);--mvp-card-stroke:var(--dsw-alias-settings-card-stroke);--mvp-inset-fill:var(--dsw-alias-bg-module-platform)}
:scope > *{min-inline-size:0}
.mvp_card{box-sizing:border-box;min-inline-size:0;padding:10px 12px;border:1px solid var(--mvp-card-stroke);border-radius:var(--dsw-radius-sm,8px);background-color:var(--mvp-card-fill)}
.mvp_cardTitle{margin:0;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}
.mvp_directory{scroll-margin-block-start:8px}
.mvp_sad_input[aria-invalid=true]{border-color:var(--dsw-alias-state-warn-primary)}
.mvp_cardNote{margin:4px 0 0;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mvp_modelTools{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--mvp-tools-gap,10px)}
.mvp_features progress{display:block;width:100%;height:4px;margin-block-start:6px;accent-color:var(--dsw-alias-brand-primary)}
.mvp_featureGroups{display:grid;gap:14px;grid-template-columns:minmax(0,1fr);margin-block-start:12px}
.mvp_featureGroup{min-inline-size:0;font-size:12px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mvp_featureGroup > .mvp_cardTitle{font-size:12px;color:var(--dsw-alias-label-secondary);padding-block-end:4px}
.mvp_featureHeading{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px}
.mvp_toolGroup{display:grid;gap:6px;min-inline-size:0;grid-template-columns:minmax(0,1fr)}
.mvp_toolHeading{margin:4px 0 0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.mvp_featureRow .mvp_button{max-inline-size:100%;height:auto;min-height:26px;white-space:normal;overflow-wrap:anywhere}
.mvp_featureGroup ul{margin:0;padding:0;list-style:none}
.mvp_featureGroup li{border-block-start:1px solid var(--dsw-alias-border-l1)}
.mvp_featureRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;min-block-size:26px;padding-block:8px;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.mvp_featureName{flex:1 1 145px;min-inline-size:0}
.mvp_featureControls,.mvp_featureConfirm{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:6px 10px;margin-inline-start:auto}
.mvp_featureControls .mvp_switch{margin:0;flex:none}
.mvp_featureConfirm{padding:8px 10px;margin-block-end:8px;background:var(--mvp-inset-fill);border-radius:var(--dsw-radius-sm,6px)}
.mvp_featureConfirm > span{flex:1 1 155px;line-height:18px}
.mvp_featureRow .mvp_cardNote{margin:2px 0 0}
.mvp_featureGroup .mvp_details{margin-block:0 8px}
.mvp_commandModeRow{display:flex;align-items:center;justify-content:space-between;gap:8px;overflow-wrap:anywhere}
.mvp_commandModeActions{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px}
:scope[hidden],.mvp_directory[hidden],.mvp_modelTools[hidden],.mvp_modules[hidden],.mvp_editor[hidden]{display:none}
.mvp_sad_head{line-height:20px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mvp_sad_head strong{font-size:13px;font-weight:600}
.mvp_sad_head .mvp_sad_status{margin-inline-start:8px}
.mvp_sad_body{display:grid;gap:8px;margin-block-start:9px;min-inline-size:0}
.mvp_sad_share{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-primary)}
.mvp_sad_share .mvp_switch{flex:none}
.mvp_sad_status{margin:0;font-size:11px;line-height:17px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mvp_sad_models{display:grid;gap:1px;min-inline-size:0}
.mvp_sad_row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);align-items:center;gap:8px;padding:6px 0;border-block-start:1px solid var(--dsw-alias-border-l1)}
.mvp_sad_model{display:grid;gap:2px;min-inline-size:0;overflow-wrap:anywhere;font-size:12px;color:var(--dsw-alias-label-primary)}
.mvp_sad_model small{font-size:11px;color:var(--dsw-alias-label-secondary)}
.mvp_sad_input{box-sizing:border-box;width:100%;min-inline-size:0;min-block-size:30px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--mvp-inset-fill);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:4px 8px}
.mvp_sad_input::placeholder{color:var(--dsw-alias-label-tertiary)}
.mvp_sad_actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;color:var(--dsw-alias-label-secondary);font-size:12px}
.mvp_sad_head:focus-visible,.mvp_sad_input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@container mvp-catalog (max-width:420px){.mvp_sad_row{grid-template-columns:minmax(0,1fr);gap:4px}}

/* --------------------------------------------------------------- header */
.mvp_head{flex:none;align-items:center;gap:6px 12px;padding-block-end:6px;display:flex;flex-wrap:wrap}
.mvp_headMain{flex:1 1 120px;min-width:0;align-items:baseline;gap:2px 10px;display:flex;flex-wrap:wrap}
.mvp_title{color:var(--dsw-alias-label-primary);margin:0;font-size:16px;font-weight:600;line-height:22px}
.mvp_summary{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.mvp_summary--dim{color:var(--dsw-alias-label-tertiary)}
.mvp_headActions{flex:none;min-inline-size:0;max-inline-size:100%;align-items:center;gap:6px;display:flex;flex-wrap:wrap}
.mvp_directoryHelp[open]{flex:1 1 100%}
.mvp_directoryHelp summary{margin-inline-start:auto;padding-block:4px;color:var(--dsw-alias-brand-primary)}
.mvp_directoryHelp dl{display:grid;gap:7px;margin:4px 0;padding:10px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent);border-radius:var(--dsw-radius-sm,6px);line-height:1.55;overflow-wrap:anywhere}
.mvp_directoryHelp dl > div{display:grid;grid-template-columns:minmax(90px,22%) minmax(0,1fr);gap:8px}
.mvp_directoryHelp dt{font-weight:550;color:var(--dsw-alias-label-primary)}
.mvp_directoryHelp dd{margin:0}
.mvp_directoryBar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:5px 10px;min-inline-size:0}
.mvp_directoryUpdates,.mvp_filters{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:10px 0;border-block-start:1px solid var(--dsw-alias-border-l1)}
.mvp_directoryBar .mvp_button,.mvp_syncControls .mvp_button,.mvp_listTools .mvp_button{max-inline-size:100%;white-space:normal;height:auto;min-height:28px;overflow-wrap:anywhere}

/* -------------------------------------------------------------- buttons */
.mvp_button{box-sizing:border-box;height:26px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;background:0 0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);padding:0 9px;font-family:inherit;font-size:12px;line-height:18px}
.mvp_button--quiet{color:var(--dsw-alias-label-secondary);border-color:transparent}
.mvp_button--quiet:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.mvp_button--accent{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent)}
.mvp_button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.mvp_button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_button:disabled{color:var(--dsw-alias-label-tertiary);cursor:default;opacity:.6}

.mvp_exportStatus{flex:1 0 100%;font-size:11px;line-height:16px;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.mvp_exportStatus:empty{position:absolute}
.mvp_exportStatus[role="alert"]{color:var(--dsw-alias-state-error-primary)}
.mvp_checkerNote{width:100%;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.mvp_checkerNote--warn{color:var(--dsw-alias-state-error-primary)}

/* --------------------------------------------------------------- filters */
.mvp_filterLabel{min-inline-size:6em;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.mvp_filterFields > .mvp_contextSelect{flex:1 1 115px;text-overflow:ellipsis;font-size:12px}
.mvp_filterFields > .mvp_searchInput{flex:2 1 155px}
.mvp_providerToolbar{display:grid;grid-template-columns:minmax(0,1fr);flex:1 1 100%;gap:5px;min-inline-size:0}
.mvp_syncControls,.mvp_syncControls label,.mvp_syncFeedback{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-inline-size:0;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.mvp_syncControls label{flex-wrap:nowrap;white-space:nowrap;max-inline-size:100%}
.mvp_syncControls select{inline-size:clamp(132px,30cqi,230px);font-size:12px;text-overflow:ellipsis}
.mvp_syncControls select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_syncHint{flex:1 1 175px;font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mvp_syncFeedback{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.mvp_syncFeedback[role=alert]{color:var(--dsw-alias-state-warn-primary)}
.mvp_syncFeedback progress{inline-size:82px;block-size:5px;accent-color:var(--dsw-alias-brand-primary)}
.mvp_syncFeedback button{margin-inline-start:auto}
.mvp_filterFields{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-inline-size:0}
.mvp_searchInput,.mvp_contextSelect{box-sizing:border-box;min-width:0;max-width:100%;height:28px;color:var(--dsw-alias-label-primary);background:var(--mvp-inset-fill);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);padding:0 8px;font-family:inherit;font-size:12px}
.mvp_searchInput{flex:1 1 160px}
.mvp_searchInput:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:1px solid var(--dsw-alias-brand-primary)}
.mvp_contextSelect{flex:0 1 auto;cursor:pointer;padding-inline:6px;font-size:11px}
.mvp_filterGroup{align-items:center;gap:4px;display:flex;flex-wrap:wrap}
.mvp_filter{box-sizing:border-box;height:24px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap;background:0 0;border:1px solid transparent;border-radius:var(--dsw-radius-sm,6px);padding:0 8px;font-family:inherit;font-size:11px;line-height:16px}
.mvp_filter[aria-pressed="true"]{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent)}
.mvp_filter:hover:not([aria-pressed="true"]){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.mvp_filter:focus-visible,.mvp_foldedRoute:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_foldedRoute{display:flex;align-items:center;gap:6px;min-height:22px;max-inline-size:100%;border:0;padding:0;background:transparent;cursor:pointer;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;text-align:start;overflow-wrap:anywhere}
.mvp_foldedRoute:hover > span{color:var(--dsw-alias-brand-primary)}
.mvp_directory .mvp_groupHead{padding:12px 0 6px}
.mvp_directory .mvp_groupName{font-weight:600;max-inline-size:100%}
.mvp_directory .mvp_rowTitle{overflow-wrap:anywhere;font-size:12px;font-weight:500}
.mvp_directory .mvp_rowHead{gap:2px 8px}
.mvp_directory .mvp_summary{font-variant-numeric:tabular-nums}

/* ------------------------------------------------------- bulk capability row */
.mvp_applyRow{flex:none;align-items:center;gap:10px;border-bottom:.5px solid var(--dsw-alias-border-l1);padding:8px 0;display:flex}
.mvp_applyText{flex:1;min-width:0;align-items:baseline;gap:8px;display:flex;flex-wrap:wrap}
.mvp_applyTitle{color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.mvp_applyHint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}

/* --------------------------------------------------------------- banners */
.mvp_banner{flex:none;color:var(--dsw-alias-label-secondary);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);margin:8px 0;padding:6px 10px;font-size:12px;line-height:18px}
.mvp_banner--warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 7%, transparent)}
.mvp_banner--error{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent)}
.mvp_note{flex:none;color:var(--dsw-alias-label-tertiary);padding:6px 0;font-size:11px;line-height:16px}

/* ---------------------------------------------------------------- groups */
.mvp_groups{flex:none;flex-direction:column;display:flex}
.mvp_group{flex:none;flex-direction:column;display:flex}
.mvp_groupHead{justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px 12px;border-bottom:.5px solid var(--dsw-alias-border-l2);padding:10px 0 6px;display:flex}
.mvp_directory .mvp_groupTitle{flex-basis:min(205px,100%)}
.mvp_groupTitle{flex:1;min-width:0;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;background:0 0;border:0;align-items:baseline;column-gap:8px;row-gap:2px;padding:0;font-family:inherit;font-size:13px;font-weight:500;line-height:20px;display:flex;flex-wrap:wrap}
.mvp_groupTitle:hover .mvp_groupName{color:var(--dsw-alias-brand-primary)}
.mvp_groupTitle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
/* The browser's summary marker and the two font triangles have different metrics. */
:scope details > summary{list-style:none}
:scope details > summary::-webkit-details-marker{display:none}
:scope details > summary::marker{content:''}
:scope .mvp_chevron,:scope details > summary::before{
  content:'';display:inline-block;box-sizing:border-box;flex:0 0 12px;inline-size:12px;block-size:12px;
  align-self:center;vertical-align:middle;color:var(--dsw-alias-label-secondary);background:currentColor;
  font-size:0;line-height:0;clip-path:polygon(23% 10%,87% 50%,23% 90%);transform-origin:center
}
:scope details > summary::before{margin-inline-end:7px;position:relative;inset-block-start:-1px}
:scope details[open] > summary::before,:scope [aria-expanded=true] > .mvp_chevron{transform:rotate(90deg)}
.mvp_groupName{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.mvp_groupCount{color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:400;font-variant-numeric:tabular-nums}
.mvp_groupCap{color:var(--dsw-alias-label-tertiary);align-items:baseline;gap:3px;font-size:11px;font-weight:400;display:inline-flex}
.mvp_sep{opacity:.5}
.mvp_kindCount{font-variant-numeric:tabular-nums}
.mvp_kindCount--image{color:var(--dsw-alias-state-business-primary)}
.mvp_kindCount--video{color:var(--dsw-alias-state-success-primary)}
.mvp_kindCount--other{color:var(--dsw-alias-state-warn-primary)}
.mvp_groupProbe{color:var(--dsw-alias-label-tertiary);border:.5px dashed var(--dsw-alias-border-l2);border-radius:4px;max-width:100%;white-space:nowrap;text-overflow:ellipsis;padding:0 5px;font-size:10px;line-height:15px;overflow:hidden}
.mvp_groupProbe--warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)}

/* ------------------------------------------------------------------ rows */
.mvp_row{justify-content:space-between;align-items:center;gap:16px;border-bottom:.5px solid var(--dsw-alias-border-l1);padding:8px 0 8px 6px;display:flex}
.mvp_row--off .mvp_rowTitle{color:var(--dsw-alias-label-secondary)}
.mvp_visibilityLabel{color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:500}
.mvp_row--gen{background:transparent;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 3%, transparent)}
.mvp_row--kind-image{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-business-primary) 70%, transparent)}
.mvp_row--kind-video{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-success-primary) 70%, transparent)}
.mvp_row--kind-embedding{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-warn-primary) 70%, transparent)}
.mvp_row--kind-rerank{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-error-primary) 60%, transparent)}
.mvp_row--kind-audio{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-business-primary) 50%, var(--dsw-alias-state-error-primary))}
.mvp_row--kind-classifier{box-shadow:inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-error-secondary) 60%, transparent)}
.mvp_row--kind-translation{box-shadow:inset 2px 0 0 var(--dsw-alias-border-l2)}
.mvp_row--kind-decision{box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}
.mvp_rowText{flex-direction:column;gap:3px;min-width:0;display:flex}
.mvp_rowHead{align-items:baseline;gap:8px;min-width:0;display:flex;flex-wrap:wrap}
.mvp_rowTitle{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.mvp_rowMeta{color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;min-width:0;max-width:100%;font-size:11px;line-height:18px;overflow:hidden}
.mvp_rowActions{flex:none;align-items:center;gap:6px;display:flex}
.mvp_editButton{height:24px;padding:0 8px;font-size:11px}

/* ---------------------------------------------------------------- switch */
.mvp_switch{position:relative;flex:none;box-sizing:border-box;width:34px;height:19px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-border-l2);cursor:pointer;transition:background-color .15s ease}
.mvp_switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}
.mvp_switch:disabled{opacity:.45;cursor:default}
.mvp_switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mvp_thumb{position:absolute;top:3px;left:3px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-bg-base);box-shadow:0 1px 2px var(--dsw-alias-border-l2);transition:transform .15s ease}
.mvp_switch[aria-checked="true"] .mvp_thumb{transform:translateX(15px)}
.mvp_switch[aria-checked="false"] .mvp_thumb{background:var(--dsw-alias-label-secondary)}

/* ------------------------------------------------------------------ tags */
.mvp_tags{flex-wrap:wrap;align-items:center;gap:4px;display:flex}
.mvp_tag{box-sizing:border-box;max-width:100%;height:17px;color:var(--dsw-alias-label-secondary);white-space:nowrap;background:0 0;border:.5px solid var(--dsw-alias-border-l2);border-radius:4px;align-items:center;padding:0 5px;font-size:10px;line-height:15px;display:inline-flex;overflow:hidden;text-overflow:ellipsis}
.mvp_tag--accent{color:var(--dsw-alias-brand-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent)}
.mvp_tag--vision{color:var(--dsw-alias-state-business-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, transparent)}
.mvp_tag--kind{font-weight:500}
.mvp_tag--kind-image{color:var(--dsw-alias-state-business-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-business-primary) 55%, transparent)}
.mvp_tag--kind-video{color:var(--dsw-alias-state-success-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, transparent)}
.mvp_tag--kind-embedding{color:var(--dsw-alias-state-warn-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent)}
.mvp_tag--kind-rerank{color:var(--dsw-alias-state-error-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 50%, transparent)}
.mvp_tag--kind-audio{color:color-mix(in srgb, var(--dsw-alias-state-business-primary) 50%, var(--dsw-alias-state-error-primary));background:transparent;background:color-mix(in srgb, color-mix(in srgb, var(--dsw-alias-state-business-primary) 50%, var(--dsw-alias-state-error-primary)) 12%, transparent);border-color:color-mix(in srgb, color-mix(in srgb, var(--dsw-alias-state-business-primary) 50%, var(--dsw-alias-state-error-primary)) 50%, transparent)}
.mvp_tag--kind-classifier{color:var(--dsw-alias-state-error-secondary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-state-error-secondary) 12%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-state-error-secondary) 55%, transparent)}
.mvp_tag--kind-translation{color:var(--dsw-alias-label-tertiary);border-color:var(--dsw-alias-border-l2)}
.mvp_tag--kind-decision{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent)}
.mvp_tag--kind-unknown{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
.mvp_tag--inferred{border-style:dashed}
.mvp_tag--muted{color:var(--dsw-alias-label-tertiary);border-color:var(--dsw-alias-border-l1)}

/* --------------------------------------------------------------- editor */
.mvp_editor{border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);margin:4px 0 8px;padding:10px 12px;background:transparent;background:color-mix(in srgb, var(--dsw-alias-label-primary) 2%, transparent)}
.mvp_editorHead{margin-bottom:8px}
.mvp_editorTitle{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.mvp_editorSub{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.mvp_editorGrid{flex-wrap:wrap;align-items:flex-start;gap:8px 14px;display:flex}
.mvp_field{flex-direction:column;gap:3px;min-width:140px;display:flex}
.mvp_field--wide{flex:1 1 100%}
.mvp_fieldLabel{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.mvp_select,.mvp_number{box-sizing:border-box;height:26px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);padding:0 6px;font-family:inherit;font-size:12px}
.mvp_chips{flex-wrap:wrap;gap:4px;display:flex}
.mvp_chip{box-sizing:border-box;height:23px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:.5px solid var(--dsw-alias-border-l2);border-radius:999px;padding:0 9px;font-family:inherit;font-size:11px}
.mvp_chip[aria-pressed="true"]{color:var(--dsw-alias-brand-primary);background:transparent;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, transparent)}
.mvp_chip:disabled{opacity:.45;cursor:default}
.mvp_check{color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;font-size:12px;line-height:18px;display:inline-flex;cursor:pointer}
.mvp_editorNote{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.mvp_editorError{color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;margin-top:6px}
.mvp_editorFooter{justify-content:space-between;align-items:flex-end;gap:12px;margin-top:10px;display:flex;flex-wrap:wrap}
.mvp_editorActions{align-items:center;gap:6px;display:flex}

/* -------- shared list, field sources, confirmation and status surfaces */
.mvp_page > *{min-width:0}
.mvp_modelBlock{flex:none;min-width:0}
.mvp_listTools,.mvp_bulkVisibility{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-inline-size:0}
.mvp_listTools{justify-content:space-between;padding-block-start:10px;border-block-start:1px solid var(--dsw-alias-border-l1)}
.mvp_bulkVisibility .mvp_summary{margin-inline-end:6px;color:var(--dsw-alias-label-primary)}
.mvp_details{font-size:12px;color:var(--dsw-alias-label-secondary);min-width:0}
.mvp_details summary{cursor:pointer;width:fit-content;max-width:100%}
.mvp_details p,.mvp_preview p{margin:4px 0;line-height:1.55}
.mvp_applyRow .mvp_details[open]{flex:1 1 100%}
.mvp_applyRow{flex-wrap:wrap}
.mvp_visibilityLabel,.mvp_factsButton{font-size:11px}
.mvp_factsButton{color:var(--dsw-alias-label-secondary);background:none;border:0;font-family:inherit;cursor:pointer;padding:1px 4px;text-decoration:underline;text-underline-offset:2px}
.mvp_facts{font-size:12px;color:var(--dsw-alias-label-secondary);padding:5px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-wrap:anywhere}
.mvp_facts ul,.mvp_targetList{margin:4px 0;padding-inline-start:20px}
.mvp_sourcesLinks{display:flex;flex-wrap:wrap;gap:4px 12px}
.mvp_sourcesLinks a{color:var(--dsw-alias-brand-primary);overflow-wrap:anywhere}
.mvp_receipt{flex:none;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary);border-inline-start:3px solid var(--dsw-alias-brand-primary);margin:6px 0;padding:5px 10px;overflow-wrap:anywhere}
.mvp_preview{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);border-inline-start:2px solid var(--dsw-alias-border-l2);margin-top:6px;padding:4px 10px;overflow-wrap:anywhere}
.mvp_editor{flex:none;min-width:0;overflow-wrap:anywhere}
.mvp_editorHead{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px}
.mvp_editorTitle{margin:0;font-weight:550}
.mvp_editor .mvp_field{box-sizing:border-box;max-width:100%;border:0;margin:0;padding:0;min-inline-size:0}
.mvp_editor .mvp_fieldLabel{color:var(--dsw-alias-label-secondary)}
.mvp_editor .mvp_editorActions,.mvp_dialog .mvp_editorActions{flex-wrap:wrap}
.mvp_editor .mvp_editorFooter{align-items:center;gap:8px 12px}
.mvp_editorNote{margin:4px 0}
.mvp_details summary:focus-visible,.mvp_factsButton:focus-visible,.mvp_sourcesLinks a:focus-visible,.mvp_editor :focus-visible,.mvp_dialog :focus-visible,.mvp_contextSelect:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mvp_targetList{max-height:11rem;overflow:auto}
.mvp_dialog{box-sizing:border-box;width:min(32rem,calc(100% - 32px));max-height:80dvh;overflow:auto;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:16px 20px;font:inherit;font-size:13px;line-height:1.55;overflow-wrap:anywhere}
.mvp_dialog::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 35%,transparent)}
.mvp_dialogTitle{font-size:15px;line-height:1.5;margin:0}
.mvp_dialog .mvp_editorActions{justify-content:flex-end;margin-top:12px}
@container mvp-catalog (max-width:560px){
  .mvp_filterFields > .mvp_searchInput{flex-basis:100%}
  .mvp_filterFields > .mvp_contextSelect{flex-basis:100px}
  .mvp_filterLabel{flex-basis:100%}
  .mvp_syncHint{flex-basis:100%}
}
@container mvp-catalog (max-width:420px){
  .mvp_directoryHelp dl > div{grid-template-columns:minmax(0,1fr);gap:1px}
  .mvp_filterFields > .mvp_contextSelect{flex-basis:max(120px,calc(50% - 3px))}
  .mvp_bulkVisibility .mvp_summary{flex-basis:100%}
  .mvp_syncControls label{flex:1 1 150px}
  .mvp_syncControls select{flex:1;min-inline-size:0}
  .mvp_card{padding-inline:9px}
  .mvp_card.mvp_checker{padding:0}
  .mvp_card.mvp_checker--unavailable{padding:9px}
  .mvp_headActions{flex:1 1 100%;min-inline-size:0}
  .mvp_searchInput{inline-size:100%;min-inline-size:0;max-inline-size:none;flex-basis:100%}
  .mvp_groupHead,.mvp_row{column-gap:5px;flex-wrap:wrap}
  .mvp_groupTitle,.mvp_rowText{flex:1 1 9rem}
  .mvp_rowActions{gap:4px;margin-inline-start:auto}
  .mvp_editor{padding:8px}
}
@container mvp-catalog (max-width:280px){
  .mvp_groupTitle,.mvp_rowText{flex-basis:100%}
  .mvp_headActions .mvp_button,.mvp_listTools .mvp_button{white-space:normal;height:auto;min-height:26px}
}
@media(prefers-reduced-motion:reduce){.mvp_thumb,.mvp_switch,.mvp_progressFill{transition:none}}

/* --------------------------------------------------------------- checker */
.mvp_card.mvp_checker{padding:0}
.mvp_card.mvp_checker--unavailable{padding:10px 12px}
.mvp_checkerBar{display:flex;align-items:center;gap:6px;padding-inline-end:6px}
.mvp_checkerBar .mvp_button{flex-shrink:0}
.mvp_checkerHead{box-sizing:border-box;flex:1;min-width:0;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;background:0 0;border:0;align-items:baseline;gap:4px 8px;padding:7px 10px;font-family:inherit;font-size:12px;line-height:18px;display:flex;flex-wrap:wrap}
.mvp_checkerHead:hover{background:var(--dsw-alias-interactive-bg-hover)}
.mvp_checkerHead:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.mvp_checkerTitle{font-weight:500;flex:none}
.mvp_checkerSummary{color:var(--dsw-alias-label-secondary);flex:1 1 120px;min-width:0;font-size:11px;font-variant-numeric:tabular-nums}
.mvp_badge{flex:none;color:var(--dsw-alias-state-warn-primary);border:.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent);border-radius:999px;padding:0 6px;font-size:10px;line-height:15px}
.mvp_checkerBody{border-top:.5px solid var(--dsw-alias-border-l2);padding:10px}
.mvp_checkerModes{min-inline-size:0;border:0;margin:0 0 6px;padding:0;display:flex;flex-wrap:wrap;gap:4px 6px}
.mvp_checkerModes legend{margin-bottom:4px;padding:0}
.mvp_checkerMode{align-items:center;gap:5px;display:inline-flex;padding:4px 8px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);cursor:pointer;font-size:12px;line-height:16px}
.mvp_checkerMode input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.mvp_checkerMode:has(input:checked){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent)}
.mvp_checkerMode:has(input:disabled){cursor:default;opacity:.75}
.mvp_checkerMode:has(input:focus-visible){outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_checkerHint{color:var(--dsw-alias-label-secondary);margin:0 0 8px;font-size:11px;line-height:16px}
.mvp_checkerForm,.mvp_checkerAdvanced{align-items:flex-end;gap:8px;display:flex;flex-wrap:wrap}
.mvp_checkerForm .mvp_field,.mvp_checkerAdvanced .mvp_field{min-width:0;max-width:100%}
.mvp_checkerForm .mvp_select,.mvp_checkerAdvanced .mvp_select{min-width:120px;max-width:100%}
.mvp_checkerAdvanced{padding:6px 0}
.mvp_checkerAdvanced .mvp_check{min-height:26px}
.mvp_checkerDetails{margin-top:8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.mvp_checkerDetails summary{cursor:pointer;width:fit-content;max-width:100%}
.mvp_checkerDetails summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mvp_checkerOptionNote{color:var(--dsw-alias-state-warn-primary)}
.mvp_checkerNotice{box-sizing:border-box;margin-top:5px;overflow-wrap:anywhere}
.mvp_checkerBar + .mvp_checkerNotice{margin:0;padding:0 10px 6px}
.mvp_checkerProgress{align-items:center;gap:5px 10px;margin-top:8px;display:flex;flex-wrap:wrap}
.mvp_progressBar{flex:1 1 160px;min-width:120px;height:4px;border-radius:999px;background:var(--dsw-alias-border-l2);overflow:hidden}
.mvp_progressFill{height:100%;background:var(--dsw-alias-brand-primary);transition:width .2s ease;display:block}
.mvp_checkerProgressText{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.mvp_checkerErrors{margin-top:10px}
.mvp_checkerErrorsTitle{color:var(--dsw-alias-state-warn-primary);margin-bottom:4px;font-size:11px;line-height:16px}
.mvp_errorList{max-height:150px;color:var(--dsw-alias-label-secondary);margin:0;padding-left:18px;font-size:11px;line-height:16px;overflow-y:auto}
.mvp_errorList li{margin-bottom:3px;overflow-wrap:anywhere}
.mvp_sources{margin-top:10px}
.mvp_sourcesTitle{color:var(--dsw-alias-label-tertiary);margin-bottom:4px;font-size:11px;line-height:16px}
.mvp_sourceList{max-height:150px;margin:0;padding:0;list-style:none;font-size:11px;line-height:16px;overflow-y:auto}
.mvp_sourceList li{flex-wrap:wrap;align-items:baseline;gap:6px;padding:2px 0;display:flex}
.mvp_sourceName{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.mvp_sourceState{flex:none;border-radius:4px;padding:0 4px;font-size:10px;line-height:14px;border:.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary)}
.mvp_source--ok .mvp_sourceState{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent)}
.mvp_source--bad .mvp_sourceState{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent)}
.mvp_sourceCount{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.mvp_sourceMsg{flex:1 1 100%;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px}

/* ---------------------------------------------------------------- footer */
.mvp_footer{flex:none;align-items:center;gap:14px;color:var(--dsw-alias-label-tertiary);border-top:.5px solid var(--dsw-alias-border-l1);margin-top:12px;padding-top:8px;font-size:11px;line-height:16px;display:flex;flex-wrap:wrap}
.mvp_footerItem{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
`
