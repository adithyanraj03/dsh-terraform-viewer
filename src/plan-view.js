// The host side of a loaded plan. Full attribute values stay here; the browser
// receives summary rows and only the detail for one resource at a time.

import { randomUUID } from 'node:crypto'
import { maskAttrs, summaryLine, toMarkdown, toSummary } from '../lib/plan-core.js'

function rowOf(resource, index) {
  const row = {
    i: index,
    address: resource.address,
    module: resource.module,
    mode: resource.mode,
    type: resource.type,
    name: resource.name,
    action: resource.action,
    forces: resource.forces,
    keys: resource.changedKeys,
    n: resource.n,
  }
  if (resource.replaceOrder) row.order = resource.replaceOrder
  if (resource.reason) row.reason = resource.reason
  if (resource.previousAddress) row.prev = resource.previousAddress
  if (resource.importId !== undefined) row.importId = resource.importId
  if (resource.importIdUnknown) row.importIdUnknown = true
  if (resource.deposed) row.deposed = resource.deposed
  if (resource.unparsed?.length) row.unparsed = resource.unparsed.length
  return row
}

/** Output values masked unless the caller has revealed that named output. */
export function outputRows(outputs, revealedNames = new Set()) {
  return outputs.map((output) => {
    const row = { name: output.name, action: output.action }
    const show = revealedNames.has(output.name)
    if (output.beforeSensitive || output.afterSensitive) row.sensitive = true
    if (output.before !== undefined) {
      if (output.beforeSensitive && !show) row.maskedBefore = true
      else row.before = output.before
    }
    if (output.after !== undefined) {
      if (output.afterSensitive && !show) row.maskedAfter = true
      else row.after = output.after
    }
    if (output.afterUnknown) row.afterUnknown = true
    if (output.afterPartlyUnknown) row.afterPartlyUnknown = true
    return row
  })
}

export function planInfo(view) {
  const plan = view.plan
  const maskedOutputs = outputRows(plan.outputs)
  return {
    id: view.id,
    label: view.label,
    detail: view.detail,
    path: view.path,
    source: view.source,
    kind: plan.source,
    flavor: plan.flavor,
    version: plan.terraformVersion,
    formatVersion: plan.formatVersion,
    timestamp: plan.timestamp,
    errored: plan.errored,
    planLine: plan.planLine,
    counts: plan.counts,
    summary: summaryLine(plan.counts),
    rows: plan.resources.map(rowOf),
    drift: plan.drift.map(rowOf),
    outputs: maskedOutputs,
    checks: plan.checks,
    diagnostics: plan.diagnostics,
    notes: plan.notes,
    unparsed: plan.unparsed.slice(0, 200),
    masked: true,
    destructiveFirst: true,
    showUnchanged: false,
    ms: plan.ms,
  }
}

export function detailFor(view, index, drift, reveals = []) {
  const list = drift ? view.plan.drift : view.plan.resources
  const resource = list[index]
  if (!resource) throw new Error(`resource ${index} is not in this plan`)
  const attrs = maskAttrs(resource.attrs, new Set(Array.isArray(reveals) ? reveals : []))
  return { i: index, drift: Boolean(drift), attrs }
}

export function getOutputs(view, reveals = []) {
  return outputRows(view.plan.outputs, new Set(Array.isArray(reveals) ? reveals : []))
}

export function markdownFor(view) {
  return toMarkdown(view.plan, { title: view.label })
}

export function summaryFor(view) {
  return toSummary(view.plan, view.label)
}

/**
 * Code-mode text for a plan. A text plan is already masked by Terraform and
 * can be shown verbatim. A JSON plan (including the JSON read from a binary
 * plan) is reduced to the parsed, masked model — never the raw provider
 * values — so the browser cannot show a secret that the overview hid.
 */
export function planCodeFor(view) {
  const plan = view.plan
  if (plan.source === 'text' && view.raw?.kind === 'text') {
    return { kind: 'text', text: view.raw.text }
  }
  const resource = (r) => ({
    address: r.address,
    previous_address: r.previousAddress,
    module: r.module,
    mode: r.mode,
    type: r.type,
    name: r.name,
    index: r.index,
    deposed: r.deposed,
    action: r.action,
    actions: r.actions,
    replace_order: r.replaceOrder,
    reason: r.reason,
    import_id: r.importId,
    import_id_unknown: r.importIdUnknown,
    changed_keys: r.changedKeys,
    forces: r.forces,
    counts: r.n,
    attrs: maskAttrs(r.attrs),
  })
  const safe = {
    format_version: plan.formatVersion,
    terraform_version: plan.terraformVersion,
    timestamp: plan.timestamp,
    errored: plan.errored,
    counts: plan.counts,
    resources: plan.resources.map(resource),
    resource_drift: plan.drift.map(resource),
    output_changes: outputRows(plan.outputs),
    checks: plan.checks,
    diagnostics: plan.diagnostics,
  }
  return { kind: 'json', text: JSON.stringify(safe, null, 2) }
}

/** Keeps loaded plans in memory, with a small LRU cap so large plans are eventually released. */
export class PlanStore {
  constructor(max = 8) {
    this.max = max
    this.items = new Map()
  }

  add(view) {
    const id = randomUUID()
    const entry = { id, ...view }
    this.items.set(id, entry)
    while (this.items.size > this.max) {
      const oldest = this.items.keys().next().value
      this.items.delete(oldest)
    }
    return entry
  }

  get(id) {
    return this.items.get(id)
  }

  remove(id) {
    this.items.delete(id)
  }

  clear() {
    this.items.clear()
  }
}
