/** Bulk capability switch and receipts. */
export const CHECKER_CSS = `
.mvp_bulkSection{margin-top:12px;border-top:1px solid var(--dsw-alias-border-l2);padding-top:6px}
.mvp_bulkSection .mvp_applyRow{border-bottom:0}
.mvp_bulkToggle{display:inline-flex;align-items:center;gap:10px;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.mvp_bulkToggle[aria-disabled="true"]{opacity:.55;cursor:default}
.mvp_bulkToggle .mvp_switch{cursor:inherit}
.mvp_bulkToggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mvp_bulkItems{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.mvp_bulkItems summary{cursor:pointer;max-width:100%;color:var(--dsw-alias-label-primary)}
.mvp_bulkItems ol{margin:6px 0;padding-inline-start:2em;max-height:12rem;overflow:auto;scrollbar-gutter:stable}
.mvp_bulkItems li{padding:3px 0}
.mvp_bulkItems summary:focus-visible,.mvp_bulkItems ol:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_bulkKey{font-weight:500;color:var(--dsw-alias-label-primary)}
.mvp_bulkMeta{font-size:12px;color:var(--dsw-alias-label-secondary)}
`