// dsh-terraform-viewer sidebar styles. Every color is a DSH theme token with a
// neutral fallback; action colors inherit the host's success/warn/error tokens.
export const CSS = `
.tfv-root {
  --tfv-border: var(--dsw-alias-border-l1, color-mix(in srgb, currentColor 17%, transparent));
  --tfv-border-strong: var(--dsw-alias-border-l2, color-mix(in srgb, currentColor 28%, transparent));
  --tfv-surface: var(--dsw-alias-bg-layer-1, color-mix(in srgb, currentColor 4%, transparent));
  --tfv-surface-2: var(--dsw-alias-bg-layer-2, color-mix(in srgb, currentColor 7%, transparent));
  --tfv-hover: color-mix(in srgb, currentColor 7%, transparent);
  --tfv-add: var(--dsw-alias-state-success-primary, #3c9a5f);
  --tfv-change: var(--dsw-alias-state-warn-primary, #b7791f);
  --tfv-remove: var(--dsw-alias-state-error-primary, #d14343);
  --tfv-brand: var(--dsw-alias-brand-primary, #4c86d9);
  --tfv-muted: var(--dsw-alias-label-secondary, currentColor);
  --tfv-faint: var(--dsw-alias-label-secondary, currentColor);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  color: var(--dsw-alias-label-primary, inherit);
  font-size: 12.5px;
  line-height: 1.45;
}
.tfv-root *, .tfv-root *::before, .tfv-root *::after { box-sizing: border-box; }
.tfv-root button, .tfv-root input, .tfv-root select { font: inherit; color: inherit; }
.tfv-root button { cursor: pointer; }
.tfv-root button:disabled { cursor: default; opacity: .5; }
.tfv-root :focus-visible { outline: 2px solid var(--tfv-brand); outline-offset: 2px; border-radius: 4px; }
.tfv-page { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; }
.tfv-bar { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; padding: 7px 9px 6px; border-bottom: 1px solid var(--tfv-border); min-width: 0; }
.tfv-bar-main { min-width: 0; flex: 1 1 auto; }
.tfv-bar-title { font-size: 12.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfv-bar-sub { font-size: 10.5px; color: var(--tfv-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfv-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 9px 9px 16px; }
.tfv-icon-btn { flex: 0 0 auto; display: inline-grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--tfv-muted); font-size: 15px; line-height: 1; }
.tfv-icon-btn:hover { background: var(--tfv-hover); color: inherit; }
.tfv-btn { border: 1px solid var(--tfv-border-strong); border-radius: 6px; padding: 3px 8px; background: transparent; color: inherit; line-height: 1.4; }
.tfv-btn:hover:not(:disabled) { background: var(--tfv-hover); }
.tfv-btn.main { border-color: transparent; background: var(--tfv-brand); color: var(--dsw-alias-label-primary-foreground, #fff); }
.tfv-btn.main:hover:not(:disabled) { background: color-mix(in srgb, var(--tfv-brand) 86%, currentColor); }
.tfv-btn.small { padding: 2px 6px; font-size: 11px; }
.tfv-btn.danger { color: var(--tfv-remove); border-color: color-mix(in srgb, var(--tfv-remove) 45%, var(--tfv-border)); }
.tfv-link-btn { border: 0; padding: 0; background: transparent; color: var(--tfv-brand); text-decoration: underline; text-underline-offset: 2px; }
.tfv-link-btn:hover { color: color-mix(in srgb, var(--tfv-brand) 80%, currentColor); }
.tfv-url { color: var(--tfv-muted); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfv-welcome { padding: 8px 0 12px; }
.tfv-welcome h2 { margin: 0 0 2px; font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
.tfv-welcome p { margin: 0; color: var(--tfv-muted); }
.tfv-section { margin-top: 16px; }
.tfv-section-head { display: flex; align-items: baseline; gap: 6px; margin: 0 2px 5px; font-size: 11px; font-weight: 650; color: var(--tfv-muted); text-transform: uppercase; letter-spacing: .045em; }
.tfv-count { font-weight: 500; letter-spacing: 0; opacity: .85; }
.tfv-empty { color: var(--tfv-muted); padding: 6px 2px; }
.tfv-search { width: 100%; margin: 0 0 9px; padding: 5px 8px; border: 1px solid var(--tfv-border); border-radius: 6px; background: var(--tfv-surface); }
.tfv-search::placeholder { color: var(--tfv-muted); }
.tfv-module { margin-bottom: 6px; border: 1px solid var(--tfv-border); border-radius: 7px; background: var(--tfv-surface); }
.tfv-module-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px; }
.tfv-module-text { min-width: 0; flex: 1 1 auto; }
.tfv-module-name { display: block; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; overflow-wrap: anywhere; }
.tfv-module-sub { display: block; color: var(--tfv-muted); font-size: 10.5px; }
.tfv-file { display: flex; align-items: center; gap: 7px; width: 100%; padding: 4px 5px; border: 0; border-radius: 5px; background: transparent; text-align: left; }
.tfv-file:hover { background: var(--tfv-hover); }
.tfv-file-glyph { flex: 0 0 auto; display: inline-grid; place-items: center; width: 24px; height: 20px; border: 1px solid var(--tfv-border); border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 8.5px; font-weight: 700; color: var(--tfv-brand); }
.tfv-file-glyph.plan { color: var(--tfv-remove); }
.tfv-file-main { min-width: 0; flex: 1 1 auto; }
.tfv-file-name { display: block; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tfv-file-dir { display: block; color: var(--tfv-muted); font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tfv-run { margin-bottom: 12px; padding: 9px; border: 1px solid var(--tfv-border-strong); border-radius: 8px; background: var(--tfv-surface); }
.tfv-run-title { font-weight: 650; margin: 0 0 2px; display: flex; gap: 6px; align-items: baseline; justify-content: space-between; }
.tfv-run-desc { color: var(--tfv-muted); font-size: 11px; margin-bottom: 7px; }
.tfv-label { display: block; font-size: 10.5px; color: var(--tfv-muted); margin: 5px 0 2px; }
.tfv-select { display: block; width: 100%; background: var(--tfv-surface-2); border: 1px solid var(--tfv-border); border-radius: 5px; padding: 4px 6px; min-width: 0; }
.tfv-run-actions { display: flex; gap: 6px; align-items: center; margin-top: 8px; }
.tfv-spinner { display: inline-block; width: 11px; height: 11px; border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; border-radius: 50%; animation: tfv-spin .8s linear infinite; vertical-align: -2px; }
@keyframes tfv-spin { to { transform: rotate(360deg); } }
.tfv-job { margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--tfv-border); }
.tfv-job-msg { display: flex; gap: 6px; align-items: baseline; }
.tfv-job-msg .tfv-error { margin: 0; }
.tfv-log { max-height: 130px; overflow: auto; margin: 5px 0 0; padding: 6px; border-radius: 5px; background: color-mix(in srgb, currentColor 5%, transparent); font: 10.5px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.tfv-error { color: var(--tfv-remove); }
.tfv-warn { color: var(--tfv-change); }
.tfv-success { color: var(--tfv-add); }
.tfv-callout { margin: 7px 0; padding: 7px 8px; border: 1px solid var(--tfv-border); border-left: 3px solid var(--tfv-brand); border-radius: 5px; background: var(--tfv-surface); }
.tfv-callout.warn { border-left-color: var(--tfv-change); }
.tfv-callout.error { border-left-color: var(--tfv-remove); }
.tfv-center { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px 16px; color: var(--tfv-muted); text-align: center; }
.tfv-center .tfv-error { color: var(--tfv-remove); }
.tfv-summary-line { margin: 9px 0 7px; font-weight: 600; line-height: 1.5; }
.tfv-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.tfv-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border: 1px solid var(--tfv-border); border-radius: 999px; background: transparent; font-size: 11px; line-height: 1.6; }
.tfv-chip:hover { background: var(--tfv-hover); }
.tfv-chip[aria-pressed="true"] { border-color: var(--tfv-brand); background: color-mix(in srgb, var(--tfv-brand) 14%, transparent); }
.tfv-chip.delete, .tfv-chip.replace { color: var(--tfv-remove); }
.tfv-chip.update { color: var(--tfv-change); }
.tfv-chip.create { color: var(--tfv-add); }
.tfv-chip.symbol { padding-inline: 5px; min-width: 18px; justify-content: center; }
.tfv-filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 0; }
.tfv-filter-row .tfv-search { flex: 1 1 150px; width: auto; margin: 0; min-width: 90px; }
.tfv-checkbox { display: inline-flex; align-items: center; gap: 4px; color: var(--tfv-muted); font-size: 10.5px; white-space: nowrap; }
.tfv-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 7px; }
.tfv-meta-line { color: var(--tfv-muted); font-size: 10.5px; margin-top: 5px; overflow-wrap: anywhere; }
.tfv-compare { margin-top: 8px; }
.tfv-compare summary { cursor: pointer; color: var(--tfv-brand); font-size: 11px; }
.tfv-compare-row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; margin-top: 5px; }
.tfv-compare-row .tfv-select { flex: 1 1 140px; width: auto; }
.tfv-results-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; margin: 13px 1px 4px; color: var(--tfv-muted); font-size: 10.5px; text-transform: uppercase; letter-spacing: .045em; }
.tfv-results-head strong { color: inherit; font-weight: 650; }
.tfv-resource { margin-bottom: 2px; }
.tfv-row { display: flex; align-items: flex-start; gap: 6px; width: 100%; padding: 5px 5px; border: 0; border-radius: 5px; background: transparent; text-align: left; }
.tfv-row:hover { background: var(--tfv-hover); }
.tfv-row[aria-expanded="true"] { background: var(--tfv-surface-2); }
.tfv-symbol { flex: 0 0 auto; display: inline-grid; place-items: center; width: 21px; height: 19px; margin-top: 1px; border: 1px solid var(--tfv-border); border-radius: 4px; font: 700 10.5px/1 ui-monospace, SFMono-Regular, Consolas, monospace; }
.tfv-symbol.create { color: var(--tfv-add); border-color: color-mix(in srgb, var(--tfv-add) 38%, var(--tfv-border)); }
.tfv-symbol.delete, .tfv-symbol.replace { color: var(--tfv-remove); border-color: color-mix(in srgb, var(--tfv-remove) 38%, var(--tfv-border)); }
.tfv-symbol.update { color: var(--tfv-change); border-color: color-mix(in srgb, var(--tfv-change) 38%, var(--tfv-border)); }
.tfv-symbol.move, .tfv-symbol.import { color: var(--tfv-brand); border-color: color-mix(in srgb, var(--tfv-brand) 38%, var(--tfv-border)); }
.tfv-row-main { min-width: 0; flex: 1 1 auto; }
.tfv-address { display: block; font: 11.5px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.tfv-row-sub { display: block; margin-top: 1px; color: var(--tfv-muted); font-size: 10.5px; overflow-wrap: anywhere; }
.tfv-row-action { flex: 0 0 auto; margin-top: 1px; font-size: 10px; color: var(--tfv-muted); white-space: nowrap; }
.tfv-row.delete .tfv-row-action, .tfv-row.replace .tfv-row-action { color: var(--tfv-remove); }
.tfv-row.update .tfv-row-action { color: var(--tfv-change); }
.tfv-row.create .tfv-row-action { color: var(--tfv-add); }
.tfv-detail { margin: 0 0 8px 27px; padding: 7px 8px; border-left: 2px solid var(--tfv-border-strong); background: var(--tfv-surface); border-radius: 0 5px 5px 0; }
.tfv-detail-head { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-bottom: 4px; }
.tfv-detail-meta { color: var(--tfv-muted); font-size: 10.5px; overflow-wrap: anywhere; }
.tfv-detail-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 3px 0 5px; }
.tfv-matches { margin: 5px 0 6px; padding: 5px 6px; border: 1px solid var(--tfv-border); border-radius: 5px; background: var(--tfv-surface-2); }
.tfv-match { display: block; width: 100%; padding: 3px 4px; border: 0; background: transparent; border-radius: 4px; text-align: left; font-size: 11px; }
.tfv-match:hover { background: var(--tfv-hover); }
.tfv-match-code { display: inline-block; margin-left: 4px; color: var(--tfv-muted); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10px; }
.tfv-atts { min-width: 0; }
.tfv-attr { padding: 2px 0; }
.tfv-attr-head { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.tfv-attr-toggle { display: inline-flex; align-items: center; gap: 3px; padding: 0; border: 0; background: transparent; color: inherit; text-align: left; font: 600 11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.tfv-attr-toggle:hover { color: var(--tfv-brand); }
.tfv-attr-key { font: 600 11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.tfv-caret { color: var(--tfv-muted); font-size: 10px; flex: 0 0 auto; }
.tfv-attr-kind { font: 700 10px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace; }
.tfv-attr-kind.add { color: var(--tfv-add); }
.tfv-attr-kind.change { color: var(--tfv-change); }
.tfv-attr-kind.remove { color: var(--tfv-remove); }
.tfv-force { display: inline-block; padding: 1px 4px; border-radius: 3px; background: color-mix(in srgb, var(--tfv-remove) 14%, transparent); color: var(--tfv-remove); font-size: 9.5px; }
.tfv-link-btn { font-size: 10px; }
.tfv-attr-children { margin-left: 13px; padding-left: 7px; border-left: 1px solid var(--tfv-border); }
.tfv-attr-vals { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4px; margin: 2px 0 4px 14px; }
.tfv-val-wrap { min-width: 0; }
.tfv-val-label { display: block; margin-bottom: 1px; font-size: 9px; letter-spacing: .04em; text-transform: uppercase; color: var(--tfv-muted); }
.tfv-val-wrap.after .tfv-val-label { color: var(--tfv-add); }
.tfv-val { display: block; max-height: 200px; overflow: auto; margin: 0; padding: 3px 5px; border-radius: 4px; background: color-mix(in srgb, currentColor 4%, transparent); font: 10.5px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.tfv-secret, .tfv-unknown, .tfv-absent { color: var(--tfv-muted); font-style: italic; }
.tfv-secret { letter-spacing: .08em; }
.tfv-more-btn { margin: 5px 0; }
.tfv-card { margin-top: 12px; border: 1px solid var(--tfv-border); border-radius: 7px; background: var(--tfv-surface); overflow: hidden; }
.tfv-card > summary { cursor: pointer; padding: 6px 8px; font-size: 11px; font-weight: 650; color: var(--tfv-muted); user-select: none; }
.tfv-card[open] > summary { border-bottom: 1px solid var(--tfv-border); }
.tfv-card-body { padding: 6px 8px 8px; }
.tfv-output { padding: 5px 0; border-bottom: 1px solid var(--tfv-border); }
.tfv-output:last-child { border-bottom: 0; }
.tfv-output-head { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.tfv-output-name { font: 600 11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
.tfv-output-action { color: var(--tfv-muted); font-size: 10px; }
.tfv-check { display: block; padding: 4px 0; border-bottom: 1px solid var(--tfv-border); }
.tfv-check:last-child { border-bottom: 0; }
.tfv-check-head { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
.tfv-status { display: inline-block; padding: 0 4px; border: 1px solid var(--tfv-border); border-radius: 3px; font-size: 9.5px; }
.tfv-status.pass { color: var(--tfv-add); }
.tfv-status.fail, .tfv-status.error { color: var(--tfv-remove); }
.tfv-status.unknown { color: var(--tfv-change); }
.tfv-plain-list { margin: 4px 0 0; padding-left: 16px; overflow-wrap: anywhere; }
.tfv-plain-list li { margin: 2px 0; }
.tfv-code-area { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 5px 0 16px; background: color-mix(in srgb, currentColor 2.5%, transparent); }
.tfv-code-line { display: grid; grid-template-columns: 36px minmax(max-content, 1fr); min-height: 18px; font: 11px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre; }
.tfv-code-line.active { background: color-mix(in srgb, var(--tfv-brand) 12%, transparent); }
.tfv-line-no { padding-right: 7px; text-align: right; color: var(--tfv-muted); opacity: .65; user-select: none; }
.tfv-code-text { padding-right: 12px; }
.tfv-code-line .kw { color: var(--tfv-brand); }
.tfv-code-line .str { color: var(--tfv-change); }
.tfv-code-line .num { color: var(--tfv-add); }
.tfv-code-line .comment { color: var(--tfv-muted); opacity: .8; font-style: italic; }
.tfv-outline { margin: 7px 9px 0; }
.tfv-outline summary { cursor: pointer; font-size: 11px; color: var(--tfv-muted); }
.tfv-outline-list { margin: 4px 0 0; padding: 0; list-style: none; }
.tfv-outline-item { display: flex; justify-content: space-between; gap: 6px; width: 100%; padding: 2px 3px; border: 0; border-radius: 4px; background: transparent; text-align: left; font: 10.5px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
.tfv-outline-item:hover { background: var(--tfv-hover); }
.tfv-outline-line { color: var(--tfv-muted); }
.tfv-compare-row-item { display: flex; flex-wrap: wrap; gap: 5px; align-items: baseline; padding: 5px 0; border-bottom: 1px solid var(--tfv-border); }
.tfv-compare-row-item:last-child { border-bottom: 0; }
.tfv-compare-status { flex: 0 0 auto; font-size: 10px; color: var(--tfv-muted); }
.tfv-compare-address { flex: 1 1 140px; min-width: 0; font: 10.5px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.tfv-compare-detail { flex: 1 0 100%; color: var(--tfv-muted); font-size: 10px; overflow-wrap: anywhere; }
.tfv-footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid var(--tfv-border); color: var(--tfv-muted); font-size: 10.5px; overflow-wrap: anywhere; }
.tfv-smallcaps { font-size: 10px; letter-spacing: .04em; text-transform: uppercase; color: var(--tfv-muted); }
.tfv-doc { min-height: 0; }
.tfv-doc > .tfv-page { flex: 1 1 auto; min-height: 0; }
.tfv-docbar { flex: 0 0 auto; display: flex; align-items: center; flex-wrap: wrap; gap: 7px; padding: 6px 9px; border-bottom: 1px solid var(--tfv-border); background: var(--tfv-surface); }
.tfv-docbar-main { min-width: 0; flex: 1 1 120px; }
.tfv-docbar-title { font-size: 11.5px; font-weight: 650; line-height: 1.35; }
.tfv-docbar-sub { color: var(--tfv-muted); font-size: 10.5px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfv-docbar-badge { flex: 0 0 auto; padding: 1px 6px; border: 1px solid color-mix(in srgb, var(--tfv-add) 38%, var(--tfv-border)); border-radius: 999px; color: var(--tfv-add); font-size: 10px; }
.tfv-seg { display: inline-flex; flex: 0 0 auto; overflow: hidden; border: 1px solid var(--tfv-border); border-radius: 6px; }
.tfv-seg button { border: 0; background: transparent; padding: 2px 7px; color: var(--tfv-muted); font-size: 10.5px; line-height: 1.55; }
.tfv-seg button:hover { background: var(--tfv-hover); }
.tfv-seg button[aria-pressed="true"] { background: var(--tfv-brand); color: var(--dsw-alias-label-primary-foreground, #fff); }
.tfv-doc-notice { margin: 6px 9px; font-size: 10.5px; }
.tfv-doc-run { margin: 6px 9px 0; }
.tfv-code-caption { flex: 0 0 auto; padding: 4px 10px; border-bottom: 1px solid var(--tfv-border); color: var(--tfv-muted); font-size: 10.5px; }
.tfv-doc-scroll { border-top: 0; }
.tfv-doc-scroll:focus-visible { outline-offset: -2px; }
.tfv-wrap .tfv-code-line { grid-template-columns: 36px minmax(0, 1fr); white-space: pre-wrap; }
.tfv-wrap .tfv-code-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.tfv-tab-title { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.tfv-tab-title-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tfv-code-editor { flex: 1 1 auto; min-height: 0; overflow: hidden; background: color-mix(in srgb, currentColor 2.5%, transparent); }
.tfv-code-editor .cm-editor { height: 100%; }
@media (prefers-reduced-motion: reduce) { .tfv-spinner { animation: none; } }
`
