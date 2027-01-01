export const SUBAGENT_CSS = `
.mvp_sad_input[aria-invalid=true]{border-color:var(--dsw-alias-state-warn-primary)}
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
.mvp_sad_input{box-sizing:border-box;width:100%;min-inline-size:0;min-block-size:30px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);background:var(--mvp-we-control,var(--mvp-inset-fill));color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:4px 8px}
.mvp_sad_input::placeholder{color:var(--dsw-alias-label-tertiary)}
.mvp_sad_actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;color:var(--dsw-alias-label-secondary);font-size:12px}
.mvp_sad_head:focus-visible,.mvp_sad_input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@container mvp-catalog (max-width:420px){.mvp_sad_row{grid-template-columns:minmax(0,1fr);gap:4px}}
.mvp_sad_head{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;min-inline-size:0;overflow-wrap:anywhere}
.mvp_sad_list[hidden]{display:none}
.mvp_sad_head .mvp_sad_status{margin-inline-start:0}
.mvp_sad_select{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mvp_sad_select .mvp_groupTitle{flex:1 1 auto;flex-wrap:nowrap;min-block-size:30px}
.mvp_sad_select .mvp_groupName{white-space:normal;overflow-wrap:anywhere}
.mvp_sad_picker{display:grid;gap:6px;min-inline-size:0}
.mvp_sad_candidates{display:grid;max-block-size:min(30vh,240px);overflow:auto;gap:2px;overscroll-behavior:contain}
.mvp_sad_candidates .mvp_button{justify-content:space-between;gap:8px;min-inline-size:0;height:auto;padding-block:6px;text-align:start;overflow-wrap:anywhere;white-space:normal}
.mvp_sad_candidates small{color:var(--dsw-alias-label-secondary)}
.mvp_sad_row.mvp_sad_choice{grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto}
.mvp_sad_choice .mvp_sad_remove{min-inline-size:30px;font-size:16px}
.mvp_sad_choice .mvp_sad_remove:hover:not(:disabled){color:var(--dsw-alias-state-warn-primary)}
.mvp_sad_body [role=alert],.mvp_sad_head [role=alert]{color:var(--dsw-alias-state-warn-primary)}
@container mvp-catalog (max-width:420px){
  .mvp_sad_row.mvp_sad_choice{grid-template-columns:minmax(0,1fr) auto}
  .mvp_sad_choice .mvp_sad_input{grid-row:2;grid-column:1/-1}
}
`
