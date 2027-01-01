/** Scoped after the shared Models controls; keep editor and checker sizing in sync. */
export const CHECKER_CSS = `
.mvp_checker,.mvp_editor{font-size:13px;line-height:1.55;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}
:is(.mvp_checker,.mvp_editor) :is(.mvp_button,.mvp_select,.mvp_number,.mvp_chip){box-sizing:border-box;max-inline-size:100%;min-inline-size:0;height:auto;min-height:30px;font-size:12px;line-height:18px;padding-block:4px;white-space:normal;overflow-wrap:anywhere}
:is(.mvp_checker,.mvp_editor) .mvp_chip{min-height:27px;padding-block:3px}
:is(.mvp_checker,.mvp_editor) .mvp_fieldLabel{color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:18px}
:is(.mvp_checker,.mvp_editor) .mvp_check input{margin:0;accent-color:var(--dsw-alias-brand-primary);flex:none}
:is(.mvp_checker,.mvp_editor) .mvp_check:has(input:disabled){cursor:default;color:var(--dsw-alias-label-tertiary)}
:is(.mvp_checker,.mvp_editor) .mvp_chips{gap:6px}
.mvp_checker :is(.mvp_checkerNote,.mvp_applyHint,.mvp_checkerProgressText,.mvp_checkerSummary,.mvp_checkerDetails,.mvp_checkerHint,.mvp_sourceList,.mvp_errorList,.mvp_sourcesTitle,.mvp_checkerErrorsTitle),.mvp_editor :is(.mvp_editorNote,.mvp_editorError,.mvp_rowMeta){font-size:12px;line-height:18px}
.mvp_checker :is(.mvp_checkerNote:not(.mvp_checkerNote--warn):not(.mvp_checkerOptionNote),.mvp_applyHint,.mvp_sourcesTitle),.mvp_editor .mvp_editorNote{color:var(--dsw-alias-label-secondary)}
.mvp_checker .mvp_checkerTitle{display:block;padding:10px 12px 0;font-weight:600}
.mvp_checker .mvp_checkerBar{flex-wrap:wrap;row-gap:0}
.mvp_checkerBar .mvp_button{margin-inline-start:auto}
.mvp_checker .mvp_checkerHead{flex:1 1 12rem;align-items:center;font-size:13px;line-height:20px;padding:6px 12px 8px;overflow-wrap:anywhere}
.mvp_checkerHead .mvp_checkerSummary{flex:1 1 min(7rem,calc(100% - 20px))}
.mvp_checkerHead .mvp_badge{box-sizing:border-box;max-inline-size:100%}
.mvp_checker .mvp_checkerBody{padding:12px;display:grid;gap:10px;grid-template-columns:minmax(0,1fr)}
.mvp_checkerBody > :is(.mvp_checkerHint,.mvp_checkerModes,.mvp_checkerProgress,.mvp_checkerNotice,.mvp_checkerDetails,.mvp_sources,.mvp_checkerErrors){margin:0}
.mvp_checkerBody .mvp_checkerForm,.mvp_checkerBody .mvp_checkerAdvanced{gap:8px 16px;align-items:center}
.mvp_checkerForm .mvp_field{flex:1 1 12rem;gap:5px}
.mvp_checkerBody .mvp_checkerMode{min-block-size:20px;line-height:18px}
.mvp_checkerBody .mvp_checkerModes legend{margin-bottom:6px}
.mvp_checkerBody .mvp_checkerDetails summary{padding-block:2px;color:var(--dsw-alias-label-primary)}
.mvp_checkerBody .mvp_checkerAdvanced .mvp_field{flex-direction:row;align-items:center;gap:8px}
.mvp_checkerAdvanced .mvp_field .mvp_select{min-width:0}
.mvp_checker .mvp_checkerLaunch{display:flex;align-items:center;flex-wrap:wrap;gap:6px 14px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.mvp_checkerLaunch .mvp_checkerNotice{margin:0;flex:1 1 16rem;min-width:0}
.mvp_checkerLaunch .mvp_button{margin-inline-start:auto}
.mvp_checkerLaunch:has(.mvp_banner) .mvp_checkerNotice{flex-basis:100%}
.mvp_checkerLaunch .mvp_banner{margin:6px 0 0}
.mvp_checker > .mvp_checkerNotice{margin:0;padding:4px 12px 8px}
.mvp_checker .mvp_sourceState,.mvp_checker .mvp_sourceMsg{font-size:11px;line-height:17px}
.mvp_checker :is(.mvp_check input,.mvp_select,.mvp_number,.mvp_chip,.mvp_bulkToggle,.mvp_bulkItems ol):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}

.mvp_bulkSection{border-top:1px solid var(--dsw-alias-border-l2);padding:9px 12px 10px;min-width:0}
.mvp_bulkSection .mvp_applyRow{border:0;padding:0;gap:4px 18px;flex-wrap:wrap}
.mvp_bulkSection .mvp_applyHint{display:inline;overflow-wrap:anywhere}
.mvp_bulkSection .mvp_applyHint + .mvp_applyHint::before{content:' ';white-space:pre}
.mvp_bulkToggle{display:inline-flex;align-items:center;gap:7px;min-height:30px;max-width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.mvp_bulkToggle:first-child .mvp_applyTitle{font-size:13px;font-weight:550}
.mvp_bulkToggle[aria-disabled=true]{opacity:.65;cursor:default}
.mvp_bulkToggle .mvp_switch{cursor:inherit}
.mvp_bulkItems{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mvp_bulkItems summary{cursor:pointer;max-width:100%;color:var(--dsw-alias-label-primary)}
.mvp_bulkItems ol{margin:6px 0;padding-inline-start:2em;max-height:12rem;overflow:auto;scrollbar-gutter:stable}
.mvp_bulkItems li{padding:4px 0}
.mvp_bulkKey{font-weight:500;color:var(--dsw-alias-label-primary)}
.mvp_bulkMeta{font-size:12px;color:var(--dsw-alias-label-secondary)}
.mvp_bulkConfirm p,.mvp_plan p{margin:8px 0;color:var(--dsw-alias-label-secondary)}
.mvp_bulkConfirm .mvp_bulkSummary{color:var(--dsw-alias-label-primary);font-weight:550}
.mvp_dialog.mvp_plan{width:min(44rem,calc(100% - 24px));max-height:88dvh;padding:16px}
.mvp_dialog.mvp_plan[open]{display:flex;flex-direction:column}
.mvp_planBar,.mvp_planTitle,.mvp_planField{display:flex;flex-wrap:wrap;align-items:center;gap:5px 12px}
.mvp_planBar span{margin-inline-end:auto;font-variant-numeric:tabular-nums}
.mvp_planList{flex:1 1 auto;min-block-size:7rem;list-style:none;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;margin:6px 0 0;padding:0 4px;border-block:1px solid var(--dsw-alias-border-l2)}
.mvp_planItem{padding-block:10px}
.mvp_planItem + .mvp_planItem{border-block-start:1px solid var(--dsw-alias-border-l1)}
.mvp_planTitle .mvp_check{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:550;min-width:0}
.mvp_planFields{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;border:0;margin:8px 0 0;padding:0 0 0 18px;min-inline-size:0}
.mvp_planField > .mvp_check{min-inline-size:8rem}
.mvp_planField .mvp_number{width:9rem}
.mvp_planField .mvp_number[aria-invalid=true]{border-color:var(--dsw-alias-state-error-primary)}
.mvp_planFields .mvp_chip[aria-pressed=true]:disabled{opacity:.75}

.mvp_editor:not([hidden]){padding:12px 14px;display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.mvp_editor .mvp_editorHead{margin:0;gap:3px 10px}
.mvp_editorHead .mvp_rowMeta{white-space:normal;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.mvp_editor .mvp_editorTitle{font-size:14px;font-weight:600}
.mvp_editor .mvp_editorGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:12px 16px}
.mvp_editorGrid .mvp_field{gap:5px}
.mvp_editorGrid .mvp_field--wide{grid-column:1/-1}
.mvp_editorGrid legend{margin-bottom:5px;padding:0}
.mvp_editorScope{font-weight:400}
.mvp_editorExtras{display:flex;align-items:center;gap:4px 12px;flex-wrap:wrap}
.mvp_editorExtras .mvp_details[open]{flex:1 1 100%}
.mvp_editor .mvp_preview{margin:0;padding:6px 10px}
.mvp_editor .mvp_preview .mvp_editorActions{margin-block-start:6px}
.mvp_editor .mvp_preview .mvp_field .mvp_field{flex:1 1 10rem;max-inline-size:15rem}
.mvp_editor .mvp_editorFooter{border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px;margin:0}
.mvp_editorFooter .mvp_editorActions{margin-inline-start:auto}
.mvp_editor .mvp_editorNote{margin:0}
@container mvp-catalog (max-width:420px){
  .mvp_checker .mvp_checkerTitle,.mvp_checker .mvp_checkerHead,.mvp_card.mvp_checker--unavailable{padding-inline:9px}
  .mvp_editor:not([hidden]),.mvp_checker .mvp_checkerBody,.mvp_bulkSection{padding:10px}
  .mvp_checkerForm .mvp_field{flex-basis:100%}
  .mvp_checkerLaunch .mvp_button{flex:1 1 100%}
  .mvp_editor .mvp_editorActions{gap:6px 4px}
  .mvp_editorFooter .mvp_editorActions .mvp_button{flex:1 1 auto}
}
`
