export const SUBAGENT_CSS = `
.mvp_sad_head{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;cursor:default}
.mvp_sad_head .mvp_sad_status{margin-inline-start:0}
.mvp_sad_select{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mvp_sad_picker{display:grid;gap:6px;min-inline-size:0}
.mvp_sad_candidates{display:grid;max-block-size:min(30vh,240px);overflow:auto;gap:2px;overscroll-behavior:contain}
.mvp_sad_candidates .mvp_button{justify-content:space-between;gap:8px;min-inline-size:0;height:auto;padding-block:6px;text-align:start;overflow-wrap:anywhere;white-space:normal}
.mvp_sad_candidates small{color:var(--dsw-alias-label-secondary)}
.mvp_sad_row.mvp_sad_choice{grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto}
.mvp_sad_choice .mvp_sad_remove{min-inline-size:30px;font-size:16px}
.mvp_sad_choice .mvp_sad_remove:hover:not(:disabled){color:var(--dsw-alias-state-warn-primary)}
.mvp_sad_body [role=alert]{color:var(--dsw-alias-state-warn-primary)}
@container mvp-catalog (max-width:420px){
  .mvp_sad_row.mvp_sad_choice{grid-template-columns:minmax(0,1fr) auto}
  .mvp_sad_choice .mvp_sad_input{grid-row:2;grid-column:1/-1}
}
`
