import * as React from 'react'
import { CSS } from './styles.js'

const h = React.createElement
const { useState, useEffect, useMemo, useRef, useDeferredValue } = React

// The document-preview tab type owns the chip title for every file preview.
// We wrap only its title component, keeping the shipped FileTypeIcon for every
// non-Terraform file and replacing the icon only for the files this plugin owns.
let DshPrimitives = null
try {
  DshPrimitives = require('@deepseek-ai/dsh-client-ui-primitives')
} catch {
  DshPrimitives = null
}

const TAB_TYPE = 'dsh-terraform-viewer:tab'
const TAB_KIND = 'terraform-viewer'

const ACTION_ORDER = {
  delete: 0,
  replace: 1,
  create: 2,
  update: 3,
  import: 4,
  move: 5,
  forget: 6,
  read: 7,
  'no-op': 8,
}
const ACTION_LABEL = {
  create: 'create',
  update: 'update',
  delete: 'destroy',
  replace: 'replace',
  read: 'read',
  'no-op': 'no change',
  move: 'move',
  import: 'import',
  forget: 'forget',
}
const REASON_TEXT = {
  replace_because_tainted: 'tainted',
  replace_because_cannot_update: "the provider can't update it in place",
  replace_by_request: 'replacement requested (-replace)',
  replace_by_triggers: 'replace_triggered_by',
  delete_because_no_resource_config: 'no longer in the configuration',
  delete_because_no_module: 'its module is no longer in the configuration',
  delete_because_wrong_repetition: 'count / for_each changed form',
  delete_because_count_index: 'index out of range for count',
  delete_because_each_key: 'key no longer in for_each',
  delete_because_no_move_target: 'moved block has no target',
  read_because_config_unknown: 'config refers to values not yet known',
  read_because_dependency_pending: 'depends on a resource with changes pending',
  read_because_check_nested: 'read again to verify a check block',
}

const REMOTE_METHODS = [
  ['workspace', ['sessionId']],
  ['readTf', ['sessionId', 'path']],
  ['readPlan', ['sessionId', 'path']],
  ['detail', ['planId', 'index', 'drift', 'reveals']],
  ['outputs', ['planId', 'reveals']],
  ['copyMarkdown', ['planId']],
  ['copySummary', ['planId']],
  ['planCode', ['planId']],
  ['formatHcl', ['text']],
  ['compare', ['planIdA', 'planIdB']],
  ['blockMatches', ['sessionId', 'address']],
  ['startPlan', ['sessionId', 'moduleDir', 'varFileRel']],
  ['planJob', ['jobId']],
  ['cancelPlan', ['jobId']],
  ['closePlan', ['planId']],
]

const IDENTITY_SCHEMA = { parse: (value) => value }
const CODEC = {
  mode: 'strict',
  typeSymbol: 'dsh-terraform-viewer/json',
  schema: IDENTITY_SCHEMA,
  create: () => IDENTITY_SCHEMA,
}
const DESCRIPTORS = REMOTE_METHODS.map(([method, names]) => ({
  id: `dsh-terraform-viewer#terraformViewer/${method}`,
  service: 'terraformViewer',
  namespace: 'terraformViewer',
  method,
  invocation: { kind: 'direct' },
  parameters: names.map((name) => ({ name, wire: name, source: 'json', codec: CODEC })),
  result: CODEC,
  sourceLocation: { file: 'dsh-terraform-viewer/client.js', line: 1, column: 1 },
}))
const CONTRIBUTION = { package: 'dsh-terraform-viewer', descriptors: DESCRIPTORS }

function unwrap(answer) {
  if (answer && answer.ok === false && answer.error) {
    const error = answer.error || {}
    throw new Error((error.code ? error.code + ': ' : '') + (error.message || 'The Terraform host refused the request.'))
  }
  if (answer && Object.prototype.hasOwnProperty.call(answer, 'value')) return answer.value
  return answer
}

function makeCall(ctx) {
  return async function call(method, ...args) {
    let service
    try {
      service = ctx.get('remote.terraformViewer')
    } catch {
      service = undefined
    }
    if (!service || typeof service[method] !== 'function') {
      throw new Error('The Terraform viewer host half is not mounted. Reopen the tab or reload the page.')
    }
    return unwrap(await service[method](...args))
  }
}

const messageOf = (error) => (error instanceof Error ? error.message : String(error))
const baseName = (path) => path.slice(path.lastIndexOf('/') + 1)
const dirName = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.')
const labelOf = (action) => ACTION_LABEL[action] || action

function actionSymbol(action, order) {
  if (action === 'create') return '+'
  if (action === 'update') return '~'
  if (action === 'delete') return '−'
  if (action === 'replace') return order === 'create-delete' ? '+/−' : '−/+'
  if (action === 'read') return '≤'
  if (action === 'move') return '»'
  if (action === 'import') return '←'
  if (action === 'forget') return '−'
  return '·'
}

function reasonOf(row) {
  if (!row.reason) return ''
  return REASON_TEXT[row.reason] || row.reason.replaceAll('_', ' ')
}

function rowSearchText(row) {
  return [
    row.address,
    row.type,
    row.name,
    row.module,
    row.reason,
    row.prev,
    row.importId,
    ...(row.keys || []),
    ...(row.forces || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

function withLimit(list, limit, showAll) {
  return showAll ? list : list.slice(0, limit)
}

function TerraformIcon() {
  return h(TerraformLogo, { size: 16 })
}

function TerraformLogo({ size = 18 }) {
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      'aria-hidden': 'true',
      style: { flex: '0 0 auto', color: '#844FBA' },
    },
    h('path', {
      fill: 'currentColor',
      d: 'M1.44 0v7.575l6.561 3.79V3.787zm21.12 4.227l-6.561 3.791v7.574l6.56-3.787zM8.72 4.23v7.575l6.561 3.787V8.018zm0 8.405v7.575L15.28 24v-7.578z',
    }),
  )
}

const TERRAFORM_TAB_TITLE = /(?:\.(?:tf|tofu|tfvars|tfplan)|\.(?:tfplan|plan)\.(?:json|txt))$/i

/**
 * The document-preview tab type shares one title component for every file
 * preview. Keep its shipped file-type icon for everything else; use the
 * Terraform mark for files this plugin previews (their DSH icon is otherwise
 * just the generic page).
 */
function DocumentTabTitle(props) {
  const tab = props?.useTabInfo ? props.useTabInfo().tab : undefined
  const title = String(tab?.title ?? '')
  if (TERRAFORM_TAB_TITLE.test(title)) {
    return h(
      'span',
      { className: 'tfv-tab-title' },
      h(TerraformLogo, { size: 16 }),
      h('span', { className: 'tfv-tab-title-text' }, title),
    )
  }
  const FileIcon = DshPrimitives?.FileTypeIcon
  return h(
    'span',
    { className: 'tfv-tab-title' },
    FileIcon ? h(FileIcon, { path: title, size: 16 }) : null,
    h('span', { className: 'tfv-tab-title-text' }, title),
  )
}

const FILE_ADDRESS_PREFIX = 'dsh-resource://file/'

/** Decode a DSH file resource address into its session and workspace-relative/absolute path. */
function parseFileAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
  try {
    const end = address.search(/[?#]/)
    const parts = address.slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end).split('/')
    if (parts[0] === 'session') {
      const sessionId = decodeURIComponent(parts[1] || '')
      const path = parts.slice(2).map(decodeURIComponent).join('/')
      if (!sessionId || !path) return undefined
      return { scope: 'session', sessionId, path }
    }
    if (parts[0] === 'absolute') {
      const segments = parts.slice(1)
      const unc = segments[0] === '' && segments.length > 1
      const decoded = (unc ? segments.slice(1) : segments).map(decodeURIComponent)
      if (!decoded.length || decoded[0] === '') return undefined
      if (unc) return { scope: 'absolute', path: `//${decoded.join('/')}` }
      return { scope: 'absolute', path: /^[A-Za-z]:$/.test(decoded[0]) ? decoded.join('/') : `/${decoded.join('/')}` }
    }
  } catch {
    return undefined
  }
  return undefined
}

function fileAddress(sessionId, path) {
  const encoded = String(path || '').replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/')
  return `${FILE_ADDRESS_PREFIX}session/${encodeURIComponent(sessionId)}/${encoded}`
}

function decodePreviewContent(content) {
  if (content?.kind === 'bytes' && content.data) return new TextDecoder().decode(content.data)
  if (content?.kind === 'text') return content.text || ''
  return ''
}

async function writeClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch {
    // fall through to the selection-based fallback
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('The browser refused to copy to the clipboard.')
}

function CopyButton({ getText, label = 'Copy Markdown', onError }) {
  const [state, setState] = useState('idle')
  useEffect(() => {
    if (state !== 'done' && state !== 'error') return undefined
    const timer = setTimeout(() => setState('idle'), 1600)
    return () => clearTimeout(timer)
  }, [state])
  return h(
    'button',
    {
      type: 'button',
      className: 'tfv-btn small',
      disabled: state === 'copying',
      onClick: async () => {
        setState('copying')
        try {
          await writeClipboard(await getText())
          setState('done')
        } catch (error) {
          setState('idle')
          onError?.(messageOf(error))
        }
      },
    },
    state === 'done' ? 'Copied' : label,
  )
}

function Spinner() {
  return h('span', { className: 'tfv-spinner', 'aria-hidden': 'true' })
}

function PageBar({ title, sub, onBack, onReload, reloadLabel = 'Reload' }) {
  return h(
    'div',
    { className: 'tfv-bar' },
    onBack
      ? h(
          'button',
          { type: 'button', className: 'tfv-icon-btn', title: 'Back', 'aria-label': 'Back', onClick: onBack },
          '←',
        )
      : null,
    h(
      'div',
      { className: 'tfv-bar-main' },
      h('div', { className: 'tfv-bar-title', title: title }, title),
      sub ? h('div', { className: 'tfv-bar-sub', title: sub }, sub) : null,
    ),
    onReload
      ? h(
          'button',
          { type: 'button', className: 'tfv-icon-btn', title: reloadLabel, 'aria-label': reloadLabel, onClick: onReload },
          '↻',
        )
      : null,
  )
}

function CenterMessage({ children }) {
  return h('div', { className: 'tfv-center' }, children)
}

function JobBlock({ job }) {
  const running = job.state === 'running'
  return h(
    'div',
    { className: 'tfv-job' },
    h(
      'div',
      { className: 'tfv-job-msg', role: 'status' },
      running ? h(Spinner) : null,
      h('span', { className: job.state === 'error' ? 'tfv-error' : '' }, job.message || 'Working…'),
    ),
    job.error ? h('div', { className: 'tfv-error' }, job.error) : null,
    job.log && job.log.length
      ? h(
          'details',
          { open: job.state === 'error' },
          h('summary', { className: 'tfv-smallcaps' }, `Log (${job.log.length})`),
          h('pre', { className: 'tfv-log' }, job.log.join('\n')),
        )
      : null,
  )
}

function ValueBlock({ value, hidden, unknown, encoded }) {
  if (hidden) return h('span', { className: 'tfv-secret' }, '(sensitive)')
  if (value === undefined) {
    if (unknown) return h('span', { className: 'tfv-unknown' }, '(known after apply)')
    return h('span', { className: 'tfv-absent' }, '—')
  }
  let text
  if (typeof value === 'string') {
    if (encoded === 'json') {
      try {
        text = JSON.stringify(JSON.parse(value), null, 2)
      } catch {
        text = value
      }
    } else text = value.includes('\n') ? value : JSON.stringify(value)
  } else if (typeof value === 'object') {
    text = JSON.stringify(value, null, 2)
  } else text = String(value)
  if (text.length > 6000) text = `${text.slice(0, 6000)}\n… (${text.length - 6000} more characters)`
  return h('pre', { className: 'tfv-val' }, text)
}

function ValuePair({ attr }) {
  return h(
    'div',
    { className: 'tfv-attr-vals' },
    h(
      'div',
      { className: 'tfv-val-wrap' },
      h('span', { className: 'tfv-val-label' }, 'before'),
      h(ValueBlock, { value: attr.before, hidden: attr.maskedBefore, encoded: attr.encoded }),
    ),
    h(
      'div',
      { className: 'tfv-val-wrap after' },
      h('span', { className: 'tfv-val-label' }, 'after'),
      h(ValueBlock, { value: attr.after, hidden: attr.maskedAfter, unknown: attr.afterUnknown, encoded: attr.encoded }),
    ),
  )
}

function AttrList({ attrs, depth = 0, reveals, onToggleReveal }) {
  const [showSame, setShowSame] = useState(false)
  const changed = attrs.filter((attr) => attr.kind !== 'same')
  const same = attrs.filter((attr) => attr.kind === 'same')
  const shown = showSame ? attrs : changed
  if (shown.length === 0 && same.length === 0) return h('div', { className: 'tfv-empty' }, 'No attributes.')
  return h(
    'div',
    { className: 'tfv-atts' },
    shown.map((attr) =>
      h(AttrNode, {
        key: attr.path || attr.key,
        attr,
        depth,
        reveals,
        onToggleReveal,
      }),
    ),
    same.length
      ? h(
          'button',
          { type: 'button', className: 'tfv-link-btn tfv-more-btn', onClick: () => setShowSame((value) => !value) },
          showSame ? 'Hide' : 'Show',
          ` ${same.length} unchanged ${same.length === 1 ? 'attribute' : 'attributes'}`,
        )
      : null,
  )
}

function AttrNode({ attr, depth, reveals, onToggleReveal }) {
  const children = Array.isArray(attr.children) ? attr.children : []
  const [open, setOpen] = useState(depth === 0)
  const revealed = reveals.includes(attr.path)
  const canReveal = Boolean(attr.maskedBefore || attr.maskedAfter || revealed)
  const symbol = attr.kind === 'add' ? '+' : attr.kind === 'remove' ? '−' : attr.kind === 'change' ? '~' : '·'
  const hasChildren = children.length > 0
  return h(
    'div',
    { className: 'tfv-attr' },
    h(
      'div',
      { className: 'tfv-attr-head' },
      hasChildren
        ? h(
            'button',
            {
              type: 'button',
              className: 'tfv-attr-toggle',
              'aria-expanded': open,
              onClick: () => setOpen((value) => !value),
            },
            h('span', { className: 'tfv-caret' }, open ? '▾' : '▸'),
            h('span', null, attr.key),
          )
        : h('span', { className: 'tfv-attr-key' }, attr.key),
      h('span', { className: `tfv-attr-kind ${attr.kind}` }, symbol),
      attr.forcesReplacement ? h('span', { className: 'tfv-force' }, 'forces replacement') : null,
      canReveal
        ? h(
            'button',
            { type: 'button', className: 'tfv-link-btn', onClick: () => onToggleReveal(attr.path) },
            revealed ? 'Hide' : 'Reveal',
          )
        : null,
    ),
    hasChildren
      ? open
        ? h(
            'div',
            { className: 'tfv-attr-children' },
            h(AttrList, { attrs: children, depth: depth + 1, reveals, onToggleReveal }),
          )
        : null
      : h(ValuePair, { attr }),
  )
}

function MultiResourceList({ planId, sessionId, rows, drift, call, onOpenTf }) {
  const [expanded, setExpanded] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailError, setDetailError] = useState('')
  const [loading, setLoading] = useState(false)
  const [reveals, setReveals] = useState([])
  const [matches, setMatches] = useState(null)
  const [matchLoading, setMatchLoading] = useState(false)
  const [matchError, setMatchError] = useState('')
  const seq = useRef(0)

  async function closeDetail() {
    seq.current += 1
    setExpanded(null)
    setDetail(null)
    setDetailError('')
    setLoading(false)
    setReveals([])
    setMatches(null)
    setMatchError('')
  }

  async function toggleRow(row) {
    const key = `${drift ? 'd' : 'r'}${row.i}`
    if (expanded?.key === key) {
      await closeDetail()
      return
    }
    const ticket = ++seq.current
    setExpanded({ key, row })
    setDetail(null)
    setDetailError('')
    setReveals([])
    setMatches(null)
    setMatchError('')
    setLoading(true)
    try {
      const answer = await call('detail', planId, row.i, Boolean(drift), [])
      if (ticket === seq.current) setDetail(answer)
    } catch (error) {
      if (ticket === seq.current) setDetailError(messageOf(error))
    } finally {
      if (ticket === seq.current) setLoading(false)
    }
  }

  async function toggleReveal(path) {
    if (!expanded) return
    const next = reveals.includes(path) ? reveals.filter((item) => item !== path) : [...reveals, path]
    const ticket = ++seq.current
    setReveals(next)
    setDetailError('')
    try {
      const answer = await call('detail', planId, expanded.row.i, Boolean(drift), next)
      if (ticket === seq.current) setDetail(answer)
    } catch (error) {
      if (ticket === seq.current) setDetailError(messageOf(error))
    }
  }

  async function findBlock(address) {
    setMatchLoading(true)
    setMatchError('')
    setMatches(null)
    try {
      const found = await call('blockMatches', sessionId, address)
      if (found.length === 1) {
        onOpenTf(found[0].path, found[0].line)
      } else {
        setMatches(found)
      }
    } catch (error) {
      setMatchError(messageOf(error))
    } finally {
      setMatchLoading(false)
    }
  }

  if (!rows.length) return null
  return h(
    'div',
    { className: 'tfv-resource-list' },
    rows.map((row) => {
      const key = `${drift ? 'd' : 'r'}${row.i}`
      const open = expanded?.key === key
      const reason = reasonOf(row)
      return h(
        React.Fragment,
        { key },
        h(
          'button',
          {
            type: 'button',
            className: `tfv-row ${row.action}`,
            'aria-expanded': open,
            onClick: () => void toggleRow(row),
          },
          h('span', { className: `tfv-symbol ${row.action}` }, actionSymbol(row.action, row.order)),
          h(
            'span',
            { className: 'tfv-row-main' },
            h('span', { className: 'tfv-address' }, row.address),
            h(
              'span',
              { className: 'tfv-row-sub' },
              [reason, row.forces?.length ? `forces: ${row.forces.join(', ')}` : '', row.prev ? `from ${row.prev}` : '', row.importId ? `import ${row.importId}` : '']
                .filter(Boolean)
                .join(' · '),
            ),
          ),
          h('span', { className: 'tfv-row-action' }, labelOf(row.action)),
        ),
        open
          ? h(
              'div',
              { className: 'tfv-detail' },
              h(
                'div',
                { className: 'tfv-detail-head' },
                h('span', { className: 'tfv-detail-meta' }, row.type ? `${row.mode === 'data' ? 'data' : 'resource'} ${row.type}.${row.name}` : row.address),
                row.deposed ? h('span', { className: 'tfv-detail-meta' }, `deposed ${row.deposed}`) : null,
                row.order ? h('span', { className: 'tfv-detail-meta' }, row.order === 'create-delete' ? 'create before destroy' : 'destroy before create') : null,
              ),
              h(
                'div',
                { className: 'tfv-detail-actions' },
                h(
                  'button',
                  { type: 'button', className: 'tfv-btn small', disabled: matchLoading, onClick: () => void findBlock(row.address) },
                  matchLoading ? 'Finding block…' : 'Go to HCL block',
                ),
                row.keys?.length ? h('span', { className: 'tfv-detail-meta' }, `changed: ${row.keys.join(', ')}`) : null,
              ),
              matchError ? h('div', { className: 'tfv-error' }, matchError) : null,
              matches !== null && matches.length === 0
                ? h('div', { className: 'tfv-detail-meta' }, 'No matching HCL block was found in this workspace.')
                : null,
              matches && matches.length > 1
                ? h(
                    'div',
                    { className: 'tfv-matches' },
                    h('div', { className: 'tfv-smallcaps' }, `${matches.length} matching blocks`),
                    matches.map((match) =>
                      h(
                        'button',
                        { key: `${match.path}:${match.line}`, type: 'button', className: 'tfv-match', onClick: () => onOpenTf(match.path, match.line) },
                        match.label,
                        h('span', { className: 'tfv-match-code' }, `${match.path}:${match.line}`),
                      ),
                    ),
                  )
                : null,
              loading ? h('div', { className: 'tfv-detail-meta' }, h(Spinner), ' Loading attributes…') : null,
              detailError ? h('div', { className: 'tfv-error' }, detailError) : null,
              detail
                ? h(AttrList, {
                    attrs: detail.attrs || [],
                    reveals,
                    onToggleReveal: (path) => void toggleReveal(path),
                  })
                : null,
            )
          : null,
      )
    }),
  )
}

function OutputsSection({ info, call, onError }) {
  const [rows, setRows] = useState(info.outputs || [])
  const [reveals, setReveals] = useState([])
  if (!rows.length) return null
  async function toggle(name) {
    const next = reveals.includes(name) ? reveals.filter((item) => item !== name) : [...reveals, name]
    setReveals(next)
    try {
      setRows(await call('outputs', info.id, next))
    } catch (error) {
      onError?.(messageOf(error))
    }
  }
  return h(
    'details',
    { className: 'tfv-card', open: rows.length <= 10 },
    h('summary', null, `Outputs (${rows.length})`),
    h(
      'div',
      { className: 'tfv-card-body' },
      rows.map((row) =>
        h(
          'div',
          { className: 'tfv-output', key: row.name },
          h(
            'div',
            { className: 'tfv-output-head' },
            h('span', { className: 'tfv-output-name' }, row.name),
            h('span', { className: 'tfv-output-action' }, labelOf(row.action)),
            row.sensitive
              ? h(
                  'button',
                  { type: 'button', className: 'tfv-link-btn', onClick: () => void toggle(row.name) },
                  reveals.includes(row.name) ? 'Hide' : 'Reveal',
                )
              : null,
          ),
          h(
            'div',
            { className: 'tfv-attr-vals' },
            h(
              'div',
              { className: 'tfv-val-wrap' },
              h('span', { className: 'tfv-val-label' }, 'before'),
              h(ValueBlock, { value: row.before, hidden: row.maskedBefore }),
            ),
            h(
              'div',
              { className: 'tfv-val-wrap after' },
              h('span', { className: 'tfv-val-label' }, 'after'),
              h(ValueBlock, { value: row.after, hidden: row.maskedAfter, unknown: row.afterUnknown }),
            ),
          ),
        ),
      ),
    ),
  )
}

function ChecksAndNotes({ info }) {
  return h(
    React.Fragment,
    null,
    info.checks?.length
      ? h(
          'details',
          { className: 'tfv-card' },
          h('summary', null, `Checks (${info.checks.length})`),
          h(
            'div',
            { className: 'tfv-card-body' },
            info.checks.map((check) =>
              h(
                'div',
                { className: 'tfv-check', key: check.address },
                h(
                  'div',
                  { className: 'tfv-check-head' },
                  h('span', { className: 'tfv-output-name' }, check.address),
                  h('span', { className: `tfv-status ${check.status}` }, check.status),
                ),
                check.instances?.map((instance) =>
                  h(
                    'div',
                    { className: 'tfv-detail-meta', key: instance.address },
                    `${instance.address}: ${instance.status}`,
                    instance.problems?.length ? ` — ${instance.problems.join('; ')}` : '',
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
    info.notes?.length
      ? h(
          'details',
          { className: 'tfv-card' },
          h('summary', null, `Reader notes (${info.notes.length})`),
          h(
            'div',
            { className: 'tfv-card-body' },
            h(
              'ul',
              { className: 'tfv-plain-list' },
              info.notes.map((note, index) => h('li', { key: index }, note)),
            ),
          ),
        )
      : null,
    info.unparsed?.length
      ? h(
          'details',
          { className: 'tfv-card' },
          h('summary', null, `Unparsed lines (${info.unparsed.length})`),
          h(
            'div',
            { className: 'tfv-card-body' },
            h('pre', { className: 'tfv-log' }, info.unparsed.map((item) => `${item.line}: ${item.text}`).join('\n')),
          ),
        )
      : null,
  )
}

function Diagnostics({ diagnostics }) {
  if (!diagnostics?.length) return null
  return h(React.Fragment, null, diagnostics.map((item, index) =>
    h(
      'div',
      { key: `${index}:${item.summary}`, className: `tfv-callout ${item.severity === 'error' ? 'error' : item.severity === 'warning' ? 'warn' : ''}` },
      h('strong', null, item.severity === 'error' ? 'Error' : item.severity === 'warning' ? 'Warning' : 'Info'),
      ': ',
      item.summary,
      item.detail ? h('div', { className: 'tfv-detail-meta' }, item.detail) : null,
    ),
  ))
}

function AttrValuePair({ before, after, maskedBefore, maskedAfter, afterUnknown, encoded }) {
  return h(
    'div',
    { className: 'tfv-attr-vals' },
    h(
      'div',
      { className: 'tfv-val-wrap' },
      h('span', { className: 'tfv-val-label' }, 'before'),
      h(ValueBlock, { value: before, hidden: maskedBefore, encoded }),
    ),
    h(
      'div',
      { className: 'tfv-val-wrap after' },
      h('span', { className: 'tfv-val-label' }, 'after'),
      h(ValueBlock, { value: after, hidden: maskedAfter, unknown: afterUnknown, encoded }),
    ),
  )
}

function PlanView({ info, snapshot, call, sessionId, onBack, onOpenTf, onReload, onComparePlan, hideBar = false }) {
  const [filter, setFilter] = useState(null)
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [showUnchanged, setShowUnchanged] = useState(Boolean(info.showUnchanged))
  const [limit, setLimit] = useState(150)
  const [comparePath, setComparePath] = useState('')
  const [notice, setNotice] = useState('')
  const counts = info.counts || {}

  useEffect(() => {
    setLimit(150)
  }, [deferredQuery, filter, showUnchanged])

  const chips = useMemo(() => {
    const items = []
    const push = (key, label, n, cls = key) => {
      if (n > 0) items.push({ key, label, n, cls })
    }
    push('delete', 'destroy', counts.delete)
    push('replace', 'replace', counts.replace)
    push('create', 'add', counts.create)
    push('update', 'change', counts.update)
    push('import', 'import', counts.import)
    push('move', 'move', counts.move)
    push('forget', 'forget', counts.forget)
    push('read', 'read', counts.read)
    return items
  }, [counts.create, counts.update, counts.delete, counts.replace, counts.import, counts.move, counts.forget, counts.read])

  const filteredRows = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase()
    let rows = (info.rows || []).filter((row) => {
      if (!showUnchanged && row.action === 'no-op') return false
      if (filter === 'move') return Boolean(row.prev)
      if (filter === 'import') return row.importId !== undefined
      if (filter && row.action !== filter) return false
      return !q || rowSearchText(row).includes(q)
    })
    rows = rows.slice()
    if (info.destructiveFirst !== false) {
      rows.sort((a, b) => {
        const ao = ACTION_ORDER[a.action] ?? 99
        const bo = ACTION_ORDER[b.action] ?? 99
        return ao - bo || a.i - b.i
      })
    }
    return rows
  }, [info.rows, info.destructiveFirst, deferredQuery, filter, showUnchanged])

  const shownRows = filteredRows.slice(0, limit)
  const compareOptions = (snapshot?.planFiles || []).filter((file) => !info.path || file.path !== info.path)
  const meta = [
    info.flavor && info.flavor !== 'unknown' ? `${info.flavor === 'opentofu' ? 'OpenTofu' : 'Terraform'}${info.version ? ' ' + info.version : ''}` : '',
    info.formatVersion ? `format ${info.formatVersion}` : '',
    info.detail || '',
  ].filter(Boolean)

  return h(
    'div',
    { className: 'tfv-page' },
    hideBar
      ? null
      : h(PageBar, {
          title: info.label,
          sub: meta.join(' · '),
          onBack,
          onReload: onReload && info.path ? onReload : undefined,
          reloadLabel: 'Reload plan',
        }),
    h(
      'div',
      { className: 'tfv-scroll' },
      info.errored
        ? h('div', { className: 'tfv-callout warn' }, 'This plan failed part way; the resources below are what Terraform had planned before the error.')
        : null,
      h('div', { className: 'tfv-summary-line' }, info.summary),
      h(
        'div',
        { className: 'tfv-chips' },
        chips.map((chip) =>
          h(
            'button',
            {
              key: chip.key,
              type: 'button',
              className: `tfv-chip ${chip.cls}`,
              'aria-pressed': filter === chip.key,
              onClick: () => setFilter((current) => (current === chip.key ? null : chip.key)),
            },
            h('strong', null, chip.n),
            ' ',
            chip.label,
          ),
        ),
        filter
          ? h('button', { type: 'button', className: 'tfv-chip', onClick: () => setFilter(null) }, 'clear filter')
          : null,
      ),
      h(
        'div',
        { className: 'tfv-filter-row' },
        h('input', {
          type: 'search',
          className: 'tfv-search',
          'aria-label': 'Search resources',
          placeholder: 'Search resources, types, attributes…',
          value: query,
          onChange: (event) => setQuery(event.target.value),
        }),
        h(
          'label',
          { className: 'tfv-checkbox' },
          h('input', { type: 'checkbox', checked: showUnchanged, onChange: (event) => setShowUnchanged(event.target.checked) }),
          'unchanged',
        ),
      ),
      h(
        'div',
        { className: 'tfv-tools' },
        h(CopyButton, { getText: () => call('copyMarkdown', info.id), onError: setNotice }),
        h(CopyButton, { getText: () => call('copySummary', info.id), label: 'Copy summary', onError: setNotice }),
      ),
      notice ? h('div', { className: 'tfv-callout error', role: 'alert' }, notice) : null,
      compareOptions.length
        ? h(
            'details',
            { className: 'tfv-compare' },
            h('summary', null, 'Compare with another plan'),
            h(
              'div',
              { className: 'tfv-compare-row' },
              h(
                'select',
                {
                  className: 'tfv-select',
                  'aria-label': 'Plan to compare against',
                  value: comparePath,
                  onChange: (event) => setComparePath(event.target.value),
                },
                h('option', { value: '' }, 'Choose a plan…'),
                compareOptions.map((file) => h('option', { key: file.path, value: file.path }, file.path)),
              ),
              h(
                'button',
                { type: 'button', className: 'tfv-btn small', disabled: !comparePath, onClick: () => comparePath && onComparePlan(info, comparePath) },
                'Compare',
              ),
            ),
          )
        : null,
      h(Diagnostics, { diagnostics: info.diagnostics }),
      h(
        'div',
        { className: 'tfv-results-head' },
        h('strong', null, `${filteredRows.length} ${filteredRows.length === 1 ? 'resource' : 'resources'}`),
        filter || deferredQuery ? h('span', null, `of ${info.rows?.length || 0} in plan`) : null,
      ),
      filteredRows.length === 0
        ? h('div', { className: 'tfv-empty' }, info.rows?.length ? 'No resources match these filters.' : 'This plan has no resource changes.')
        : h(MultiResourceList, {
            planId: info.id,
            sessionId,
            rows: shownRows,
            drift: false,
            call,
            onOpenTf,
          }),
      filteredRows.length > shownRows.length
        ? h(
            'button',
            { type: 'button', className: 'tfv-btn small tfv-more-btn', onClick: () => setLimit((value) => value + 150) },
            `Show 150 more (${filteredRows.length - shownRows.length} left)`,
          )
        : null,
      info.drift?.length
        ? h(
            'details',
            { className: 'tfv-card' },
            h('summary', null, `Drift outside Terraform (${info.drift.length})`),
            h(
              'div',
              { className: 'tfv-card-body' },
              h(MultiResourceList, {
                planId: info.id,
                sessionId,
                rows: info.drift,
                drift: true,
                call,
                onOpenTf,
              }),
            ),
          )
        : null,
      h(OutputsSection, { info, call, onError: setNotice }),
      h(ChecksAndNotes, { info }),
    ),
  )
}

function CompareView({ planInfo, compareState, onBackToPlan, onBackHome, onRetry }) {
  const [showAll, setShowAll] = useState(false)
  const back = h(
    'button',
    { type: 'button', className: 'tfv-icon-btn', title: 'Back to this plan', 'aria-label': 'Back to this plan', onClick: onBackToPlan },
    '←',
  )
  if (compareState.status === 'loading') {
    return h(
      'div',
      { className: 'tfv-page' },
      h('div', { className: 'tfv-bar' }, back, h('div', { className: 'tfv-bar-main' }, h('div', { className: 'tfv-bar-title' }, 'Comparing plans'), h('div', { className: 'tfv-bar-sub' }, compareState.bPath || ''))),
      h(CenterMessage, null, h(Spinner), h('span', null, 'Reading the second plan and comparing…')),
    )
  }
  if (compareState.status === 'error') {
    return h(
      'div',
      { className: 'tfv-page' },
      h('div', { className: 'tfv-bar' }, back, h('div', { className: 'tfv-bar-main' }, h('div', { className: 'tfv-bar-title' }, 'Comparing plans'))),
      h(
        CenterMessage,
        null,
        h('strong', null, 'Could not compare'),
        h('div', { className: 'tfv-error' }, compareState.error),
        h('button', { type: 'button', className: 'tfv-btn', onClick: onRetry }, 'Try again'),
      ),
    )
  }
  const rows = compareState.rows || []
  const visible = showAll ? rows : rows.slice(0, 300)
  const statusLabel = { added: 'only in second', removed: 'only in first', action: 'action changed', attrs: 'attributes changed', same: 'same actions and changes' }
  return h(
    'div',
    { className: 'tfv-page' },
    h('div', { className: 'tfv-bar' }, back, h('div', { className: 'tfv-bar-main' }, h('div', { className: 'tfv-bar-title' }, 'Plan comparison'), h('div', { className: 'tfv-bar-sub' }, `${compareState.a} → ${compareState.b}`))),
    h(
      'div',
      { className: 'tfv-scroll' },
      onBackHome
        ? h('div', { className: 'tfv-tools' }, h('button', { type: 'button', className: 'tfv-btn small', onClick: onBackHome }, 'Workspace'))
        : null,
      h(
        'div',
        { className: 'tfv-chips', style: { marginTop: 9 } },
        Object.entries(compareState.counts || {}).filter(([, n]) => n > 0).map(([key, n]) =>
          h('span', { key, className: 'tfv-chip' }, h('strong', null, n), ' ', statusLabel[key] || key),
        ),
      ),
      rows.length === 0
        ? h('div', { className: 'tfv-empty' }, 'The plans have no differing resource changes.')
        : visible.map((row) =>
            h(
              'div',
              { key: row.address, className: 'tfv-compare-row-item' },
              h('span', { className: 'tfv-compare-status' }, statusLabel[row.status] || row.status),
              h('span', { className: 'tfv-compare-address' }, row.address),
              row.a || row.b
                ? h(
                    'span',
                    { className: 'tfv-compare-detail' },
                    row.a ? `first: ${labelOf(row.a.action)}${row.a.keys?.length ? ' — ' + row.a.keys.join(', ') : ''}` : 'not in first',
                    row.b ? ` · second: ${labelOf(row.b.action)}${row.b.keys?.length ? ' — ' + row.b.keys.join(', ') : ''}` : ' · not in second',
                    row.diff?.length ? ` · differing attributes: ${row.diff.join(', ')}` : '',
                  )
                : null,
            ),
          ),
      rows.length > visible.length
        ? h('button', { type: 'button', className: 'tfv-btn small tfv-more-btn', onClick: () => setShowAll(true) }, `Show all ${rows.length} rows`)
        : null,
      h(ChecksAndNotes, {
        info: {
          notes: [
            'Comparison lists resources whose action or changed attributes differ; no-op resources are left out.',
          ],
        },
      }),
    ),
  )
}

function TfPage({ state, onBack, onRetry }) {
  if (state.status === 'loading') {
    return h(
      'div',
      { className: 'tfv-page' },
      h(PageBar, { title: baseName(state.path), sub: 'Reading .tf file…', onBack }),
      h(CenterMessage, null, h(Spinner)),
    )
  }
  if (state.status === 'error') {
    return h(
      'div',
      { className: 'tfv-page' },
      h(PageBar, { title: baseName(state.path), sub: 'Terraform source', onBack }),
      h(
        CenterMessage,
        null,
        h('strong', null, 'Could not read this Terraform file'),
        h('div', { className: 'tfv-error' }, state.error),
        h('button', { type: 'button', className: 'tfv-btn', onClick: onRetry }, 'Try again'),
      ),
    )
  }
  if (state.status !== 'ready' || !state.doc) return null
  return h(TfView, { doc: state.doc, targetLine: state.targetLine, onBack })
}

function hclTokens(line) {
  const re = /("(?:\\.|[^"\\])*"|#.*$|\/\/.*$|\b(?:resource|data|module|variable|output|provider|terraform|locals|for_each|count|depends_on|lifecycle|dynamic|content|provisioner|connection|source|version|required_version|required_providers|backend|true|false|null)\b|\b\d+(?:\.\d+)?\b)/g
  const out = []
  let last = 0
  let match
  while ((match = re.exec(line))) {
    if (match.index > last) out.push(line.slice(last, match.index))
    const token = match[0]
    let cls = 'kw'
    if (token.startsWith('"')) cls = 'str'
    else if (token.startsWith('#') || token.startsWith('//')) cls = 'comment'
    else if (/^\d/.test(token)) cls = 'num'
    out.push(h('span', { key: match.index, className: cls }, token))
    last = re.lastIndex
  }
  if (last < line.length) out.push(line.slice(last))
  return out.length ? out : ' '
}

function jsonTokens(line) {
  const re = /("(?:\\.|[^"\\])*")\s*(:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
  const out = []
  let last = 0
  let match
  while ((match = re.exec(line))) {
    if (match.index > last) out.push(line.slice(last, match.index))
    if (match[1]) {
      out.push(h('span', { key: `${match.index}:s`, className: match[2] ? 'kw' : 'str' }, match[1]))
      if (match[2]) out.push(':')
    } else {
      const token = match[0]
      out.push(h('span', { key: `${match.index}:v`, className: /^\d|^-/.test(token) ? 'num' : 'kw' }, token))
    }
    last = re.lastIndex
  }
  if (last < line.length) out.push(line.slice(last))
  return out.length ? out : ' '
}

function CodeLines({ text, language = 'hcl' }) {
  const lines = String(text || '').split(/\r?\n/)
  return h(
    React.Fragment,
    null,
    lines.map((line, index) =>
      h(
        'div',
        { key: index + 1, className: 'tfv-code-line', 'data-line': index + 1 },
        h('span', { className: 'tfv-line-no', 'aria-hidden': 'true' }, index + 1),
        h('span', { className: 'tfv-code-text' }, language === 'json' ? jsonTokens(line) : hclTokens(line)),
      ),
    ),
  )
}

function TfView({ doc, targetLine, onBack }) {
  const [line, setLine] = useState(targetLine || 1)
  const codeRef = useRef(null)
  useEffect(() => {
    setLine(targetLine || 1)
  }, [targetLine, doc.path])
  useEffect(() => {
    const el = codeRef.current?.querySelector(`[data-line="${line}"]`)
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' })
  }, [line, doc.path])
  const lines = doc.text.split(/\r?\n/)
  return h(
    'div',
    { className: 'tfv-page' },
    h(PageBar, { title: baseName(doc.path), sub: `Read-only · ${lines.length} lines · ${doc.path}`, onBack }),
    doc.outline?.length
      ? h(
          'details',
          { className: 'tfv-outline' },
          h('summary', null, `Outline (${doc.outline.length})`),
          h(
            'div',
            { className: 'tfv-outline-list' },
            doc.outline.map((item, index) =>
              h(
                'button',
                { key: `${item.line}:${index}`, type: 'button', className: 'tfv-outline-item', onClick: () => setLine(item.line) },
                h('span', null, item.label),
                h('span', { className: 'tfv-outline-line' }, String(item.line)),
              ),
            ),
          ),
        )
      : null,
    h(
      'div',
      { className: 'tfv-code-area', ref: codeRef },
      lines.map((text, index) => {
        const number = index + 1
        return h(
          'div',
          { key: number, 'data-line': number, className: `tfv-code-line${number === line ? ' active' : ''}` },
          h('span', { className: 'tfv-line-no', 'aria-hidden': 'true' }, number),
          h('span', { className: 'tfv-code-text' }, hclTokens(text)),
        )
      }),
    ),
  )
}

function RunPanel({ module, snap, varFile, setVarFile, job, onRun, onCancelJob, onCloseRun }) {
  const running = job?.state === 'running'
  const tfvars = (snap.tfvarsFiles || []).filter((file) => dirName(file.path) === module.dir)
  const display = module.dir === '.' ? snap.name : module.dir
  return h(
    'div',
    { className: 'tfv-run' },
    h(
      'div',
      { className: 'tfv-run-title' },
      h('span', null, `Plan ${display}`),
      !running ? h('button', { type: 'button', className: 'tfv-link-btn', onClick: onCloseRun }, 'Close') : null,
    ),
    h(
      'div',
      { className: 'tfv-run-desc' },
      running ? 'Terraform is running in this folder.' : module.initialized ? 'Ready to plan this folder.' : 'Terraform will initialise this folder first.' + (snap.runtime?.autoInit === false ? ' (auto-init is off in config)' : ''),
    ),
    h('label', { className: 'tfv-label', htmlFor: 'tfv-var-file' }, 'Variable file (optional)'),
    h(
      'select',
      {
        id: 'tfv-var-file',
        className: 'tfv-select',
        value: varFile,
        disabled: running,
        onChange: (event) => setVarFile(event.target.value),
      },
      h('option', { value: '' }, 'Terraform defaults'),
      tfvars.map((file) => h('option', { key: file.path, value: file.path }, baseName(file.path))),
    ),
    h(
      'div',
      { className: 'tfv-run-actions' },
      h(
        'button',
        { type: 'button', className: 'tfv-btn main', disabled: running, onClick: () => onRun(module.dir, varFile) },
        running ? 'Planning…' : 'Run plan',
      ),
      running ? h('button', { type: 'button', className: 'tfv-btn', onClick: onCancelJob }, 'Cancel') : null,
    ),
    job ? h(JobBlock, { job }) : null,
  )
}

function HomeView({
  snap,
  snapStatus,
  snapError,
  onRefresh,
  onOpenTf,
  onOpenPlan,
  runChoice,
  onSelectRunModule,
  varFile,
  setVarFile,
  job,
  onRun,
  onCancelJob,
  onCloseRun,
}) {
  const [query, setQuery] = useState('')
  const [showAll, setShowAll] = useState(false)
  const q = query.trim().toLowerCase()
  const tfFiles = (snap.tfFiles || []).filter((file) => !q || file.path.toLowerCase().includes(q))
  const planFiles = (snap.planFiles || []).filter((file) => !q || file.path.toLowerCase().includes(q))
  const running = job?.state === 'running'
  const module = runChoice === null ? null : (snap.modules || []).find((item) => item.dir === runChoice)
  const tfVisible = withLimit(tfFiles, 150, showAll)
  const planVisible = withLimit(planFiles, 150, showAll)
  return h(
    'div',
    { className: 'tfv-page' },
    h(
      'div',
      { className: 'tfv-bar' },
      h('div', { className: 'tfv-bar-main' }, h('div', { className: 'tfv-bar-title' }, 'Terraform'), h('div', { className: 'tfv-bar-sub' }, snap.name)),
      h('button', { type: 'button', className: 'tfv-icon-btn', title: 'Refresh workspace', 'aria-label': 'Refresh workspace', onClick: onRefresh }, '↻'),
    ),
    h(
      'div',
      { className: 'tfv-scroll' },
      h(
        'div',
        { className: 'tfv-welcome' },
        h('h2', null, snap.name),
        h('p', { className: 'tfv-url', title: snap.root }, snap.root),
        snapStatus === 'refreshing' ? h('div', { className: 'tfv-meta-line' }, h(Spinner), ' Refreshing…') : null,
      ),
      snapError ? h('div', { className: 'tfv-callout error' }, snapError) : null,
      snap.truncated ? h('div', { className: 'tfv-callout warn' }, 'The file list was capped. Some nested files may not appear here.') : null,
      snap.modules?.length
        ? h(
            'section',
            { className: 'tfv-section' },
            h('div', { className: 'tfv-section-head' }, 'Modules ', h('span', { className: 'tfv-count' }, snap.modules.length)),
            snap.modules.map((item) =>
              h(
                'div',
                { key: item.dir, className: 'tfv-module' },
                h(
                  'div',
                  { className: 'tfv-module-head' },
                  h(
                    'div',
                    { className: 'tfv-module-text' },
                    h('span', { className: 'tfv-module-name' }, item.dir === '.' ? snap.name : item.dir),
                    h('span', { className: 'tfv-module-sub' }, `${item.tfFiles.length} .tf ${item.tfFiles.length === 1 ? 'file' : 'files'} · ${item.initialized ? 'initialised' : 'not initialised'}`),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'tfv-btn small',
                      disabled: running,
                      onClick: () => onSelectRunModule(item.dir),
                    },
                    'Plan…',
                  ),
                ),
              ),
            ),
          )
        : null,
      module
        ? h(RunPanel, {
            module,
            snap,
            varFile,
            setVarFile,
            job,
            onRun,
            onCancelJob,
            onCloseRun,
          })
        : null,
      h(
        'div',
        { className: 'tfv-section' },
        h('input', {
          type: 'search',
          className: 'tfv-search',
          'aria-label': 'Filter Terraform files and plans',
          placeholder: 'Filter .tf files and plans…',
          value: query,
          onChange: (event) => setQuery(event.target.value),
        }),
        h('div', { className: 'tfv-section-head' }, 'Terraform files ', h('span', { className: 'tfv-count' }, tfFiles.length)),
        tfFiles.length === 0
          ? h('div', { className: 'tfv-empty' }, q ? 'No .tf files match this filter.' : 'No .tf files in this workspace.')
          : tfVisible.map((file) =>
              h(
                'button',
                { key: file.path, type: 'button', className: 'tfv-file', onClick: () => onOpenTf(file.path) },
                h('span', { className: 'tfv-file-glyph' }, 'TF'),
                h(
                  'span',
                  { className: 'tfv-file-main' },
                  h('span', { className: 'tfv-file-name' }, baseName(file.path)),
                  dirName(file.path) !== '.' ? h('span', { className: 'tfv-file-dir' }, dirName(file.path)) : null,
                ),
              ),
            ),
        tfFiles.length > tfVisible.length
          ? h('button', { type: 'button', className: 'tfv-link-btn tfv-more-btn', onClick: () => setShowAll(true) }, `Show all ${tfFiles.length} .tf files`)
          : null,
      ),
      h(
        'div',
        { className: 'tfv-section' },
        h('div', { className: 'tfv-section-head' }, 'Plans ', h('span', { className: 'tfv-count' }, planFiles.length)),
        planFiles.length === 0
          ? h('div', { className: 'tfv-empty' }, q ? 'No plan files match this filter.' : 'No .tfplan or plan-like files in this workspace.')
          : planVisible.map((file) =>
              h(
                'button',
                { key: file.path, type: 'button', className: 'tfv-file', onClick: () => onOpenPlan(file.path) },
                h('span', { className: 'tfv-file-glyph plan' }, 'P'),
                h(
                  'span',
                  { className: 'tfv-file-main' },
                  h('span', { className: 'tfv-file-name' }, baseName(file.path)),
                  dirName(file.path) !== '.' ? h('span', { className: 'tfv-file-dir' }, dirName(file.path)) : null,
                ),
              ),
            ),
        planFiles.length > planVisible.length
          ? h('button', { type: 'button', className: 'tfv-link-btn tfv-more-btn', onClick: () => setShowAll(true) }, `Show all ${planFiles.length} plan files`)
          : null,
      ),
      h(
        'div',
        { className: 'tfv-footer' },
        h('div', null, `Terraform ${snap.runtime?.pinnedVersion || '?'} pinned · ${snap.runtime?.autoInstall !== false ? 'auto-install on first need' : 'auto-install off'}`),
        snap.runtime?.systemVersion ? h('div', null, `System Terraform ${snap.runtime.systemVersion}`) : null,
        h('div', null, 'Plan runs never apply. .tf files are read-only here.'),
      ),
    ),
  )
}

function makeTerraformTab(ctx) {
  const call = makeCall(ctx)
  return function TerraformViewerTab(props) {
    const sessionId = props?.sessionId ?? props?.scope?.sessionId ?? ''
    const [snap, setSnap] = useState(null)
    const [snapStatus, setSnapStatus] = useState('loading')
    const [snapError, setSnapError] = useState('')
    const [refreshKey, setRefreshKey] = useState(0)
    const [view, setView] = useState({ type: 'home' })
    const [tfState, setTfState] = useState({ status: 'idle' })
    const [planState, setPlanState] = useState({ status: 'idle' })
    const [compareState, setCompareState] = useState({ status: 'idle' })
    const [job, setJob] = useState(null)
    const [runChoice, setRunChoice] = useState(null)
    const [varFile, setVarFile] = useState('')
    const tfSeq = useRef(0)
    const planSeq = useRef(0)

    // A different session is a different workspace: drop view state, keep the
    // previewed data off screen until the new workspace snapshot arrives.
    useEffect(() => {
      setSnap(null)
      setSnapStatus('loading')
      setSnapError('')
      setView({ type: 'home' })
      setTfState({ status: 'idle' })
      setPlanState({ status: 'idle' })
      setCompareState({ status: 'idle' })
      setJob(null)
      setRunChoice(null)
      setVarFile('')
      tfSeq.current += 1
      planSeq.current += 1
    }, [sessionId])

    useEffect(() => {
      let live = true
      if (!sessionId) {
        setSnapError('No session is selected.')
        setSnapStatus('error')
        return undefined
      }
      setSnapError('')
      setSnapStatus('refreshing')
      call('workspace', sessionId).then(
        (next) => {
          if (!live) return
          setSnap(next)
          setSnapStatus('ready')
        },
        (error) => {
          if (!live) return
          setSnapError(messageOf(error))
          setSnapStatus('error')
        },
      )
      return () => {
        live = false
      }
    }, [sessionId, refreshKey, call])

    // If a refresh failed but we already have a snapshot, keep the old lists
    // visible and show the error as a callout instead of blanking the tab.

    useEffect(() => {
      if (!job?.jobId || job.state !== 'running') return undefined
      let cancelled = false
      let timer
      const jobId = job.jobId
      const tick = async () => {
        try {
          const next = await call('planJob', jobId)
          if (cancelled) return
          if (next.state === 'running') {
            setJob((current) => (current && current.jobId === next.id ? next : current))
            timer = setTimeout(tick, 700)
            return
          }
          setJob((current) => (current && current.jobId === next.id ? next : current))
          if (next.state === 'done' && next.result?.info) {
            setPlanState({ status: 'ready', info: next.result.info, path: undefined })
            setCompareState({ status: 'idle' })
            setRunChoice(null)
            setVarFile('')
            setView({ type: 'plan' })
            setJob(null)
            setRefreshKey((value) => value + 1)
          }
        } catch (error) {
          if (!cancelled) {
            setJob((current) =>
              current && current.jobId === jobId
                ? { ...current, state: 'error', message: 'The plan job could not be checked.', error: messageOf(error) }
                : current,
            )
          }
        }
      }
      timer = setTimeout(tick, 350)
      return () => {
        cancelled = true
        clearTimeout(timer)
      }
    }, [job?.jobId, job?.state, call, sessionId])

    function closePlanQuietly(info) {
      if (info?.id) call('closePlan', info.id).catch(() => {})
    }

    function closeCompareQuietly() {
      if (compareState?.bInfo?.id) call('closePlan', compareState.bInfo.id).catch(() => {})
    }

    function goHome() {
      tfSeq.current += 1
      planSeq.current += 1
      closePlanQuietly(planState.info)
      closeCompareQuietly()
      setView({ type: 'home' })
      setTfState({ status: 'idle' })
      setPlanState({ status: 'idle' })
      setCompareState({ status: 'idle' })
    }

    async function openTf(path, targetLine = 1) {
      const ticket = ++tfSeq.current
      setView({ type: 'tf' })
      setTfState({ status: 'loading', path, targetLine })
      try {
        const doc = await call('readTf', sessionId, path)
        if (ticket !== tfSeq.current) return
        setTfState({ status: 'ready', doc, targetLine })
      } catch (error) {
        if (ticket !== tfSeq.current) return
        setTfState({ status: 'error', path, targetLine, error: messageOf(error) })
      }
    }

    async function openPlan(path) {
      const ticket = ++planSeq.current
      closePlanQuietly(planState.info)
      closeCompareQuietly()
      setCompareState({ status: 'idle' })
      setView({ type: 'plan' })
      setPlanState({ status: 'loading', path })
      try {
        const info = await call('readPlan', sessionId, path)
        if (ticket !== planSeq.current) return
        setPlanState({ status: 'ready', info, path })
      } catch (error) {
        if (ticket !== planSeq.current) return
        setPlanState({ status: 'error', path, error: messageOf(error) })
      }
    }

    async function compareWith(info, path) {
      setCompareState({ status: 'loading', bPath: path })
      setView({ type: 'compare' })
      try {
        const bInfo = await call('readPlan', sessionId, path)
        const comparison = await call('compare', info.id, bInfo.id)
        setCompareState({ status: 'ready', ...comparison, bInfo })
      } catch (error) {
        setCompareState({ status: 'error', bPath: path, error: messageOf(error) })
      }
    }

    async function beginPlan(moduleDir, chosenVarFile) {
      if (job?.state === 'running') return
      const pending = { state: 'running', jobId: null, message: 'Starting the plan…', log: [] }
      setJob(pending)
      try {
        const started = await call('startPlan', sessionId, moduleDir, chosenVarFile || '')
        setJob((current) =>
          current === pending
            ? { ...pending, jobId: started.jobId, state: started.state || 'running', message: started.message || pending.message }
            : current,
        )
      } catch (error) {
        setJob((current) =>
          current === pending ? { ...pending, state: 'error', message: 'The plan could not start.', error: messageOf(error) } : current,
        )
      }
    }

    async function cancelJob() {
      if (!job?.jobId || job.state !== 'running') return
      try {
        await call('cancelPlan', job.jobId)
        setJob((current) => (current ? { ...current, message: 'Cancelling the plan…' } : current))
      } catch (error) {
        setJob((current) => (current ? { ...current, state: 'error', error: messageOf(error) } : current))
      }
    }

    if (!snap) {
      return h(
        'div',
        { className: 'tfv-root' },
        h(
          CenterMessage,
          null,
          snapStatus === 'error'
            ? h(
                React.Fragment,
                null,
                h('strong', null, 'Could not read this session workspace'),
                h('div', { className: 'tfv-error' }, snapError),
                h('button', { type: 'button', className: 'tfv-btn', onClick: () => setRefreshKey((value) => value + 1) }, 'Try again'),
              )
            : h(React.Fragment, null, h(Spinner), h('span', null, 'Reading the Terraform workspace…')),
        ),
      )
    }

    if (view.type === 'tf') {
      return h(
        'div',
        { className: 'tfv-root' },
        h(TfPage, {
          state: tfState,
          onBack: goHome,
          onRetry: () => void openTf(tfState.path || '', tfState.targetLine || 1),
        }),
      )
    }

    if (view.type === 'plan') {
      if (planState.status === 'loading') {
        return h(
          'div',
          { className: 'tfv-root' },
          h(
            'div',
            { className: 'tfv-page' },
            h(PageBar, { title: baseName(planState.path || 'plan'), sub: 'Reading the plan…', onBack: goHome }),
            h(CenterMessage, null, h(Spinner), h('span', null, 'Reading the plan. A missing Terraform version may be downloaded first.')),
          ),
        )
      }
      if (planState.status === 'error') {
        return h(
          'div',
          { className: 'tfv-root' },
          h(
            'div',
            { className: 'tfv-page' },
            h(PageBar, { title: baseName(planState.path || 'plan'), sub: 'Terraform plan', onBack: goHome }),
            h(
              CenterMessage,
              null,
              h('strong', null, 'Could not read this plan'),
              h('div', { className: 'tfv-error' }, planState.error),
              h('button', { type: 'button', className: 'tfv-btn', onClick: () => void openPlan(planState.path) }, 'Try again'),
            ),
          ),
        )
      }
      if (planState.status === 'ready') {
        return h(
          'div',
          { className: 'tfv-root' },
          h(PlanView, {
            key: planState.info.id,
            info: planState.info,
            snapshot: snap,
            call,
            sessionId,
            onBack: goHome,
            onOpenTf: (path, line) => void openTf(path, line),
            onReload: planState.path ? () => void openPlan(planState.path) : undefined,
            onComparePlan: (info, path) => void compareWith(info, path),
          }),
        )
      }
    }

    if (view.type === 'compare' && planState.status === 'ready') {
      return h(
        'div',
        { className: 'tfv-root' },
        h(CompareView, {
          planInfo: planState.info,
          compareState,
          onBackToPlan: () => setView({ type: 'plan' }),
          onBackHome: goHome,
          onRetry: () => void compareWith(planState.info, compareState.bPath),
        }),
      )
    }

    return h(
      'div',
      { className: 'tfv-root' },
      h(HomeView, {
        snap,
        snapStatus,
        snapError,
        onRefresh: () => setRefreshKey((value) => value + 1),
        onOpenTf: (path) => void openTf(path),
        onOpenPlan: (path) => void openPlan(path),
        runChoice,
        onSelectRunModule: (dir) => {
          if (job?.state === 'running') return
          setRunChoice(dir)
          setVarFile('')
          setJob(null)
        },
        varFile,
        setVarFile,
        job,
        onRun: (moduleDir, chosenVarFile) => void beginPlan(moduleDir, chosenVarFile),
        onCancelJob: () => void cancelJob(),
        onCloseRun: () => {
          setRunChoice(null)
          setVarFile('')
          setJob(null)
        },
      }),
    )
  }
}

function useFormattedHcl(sourceText, call, retryKey) {
  const [state, setState] = useState({ status: 'idle', text: '', version: '', error: '' })
  const seq = useRef(0)
  useEffect(() => {
    const ticket = ++seq.current
    let live = true
    if (!sourceText) {
      setState({ status: 'formatted', text: '', version: '', error: '' })
      return () => {
        live = false
      }
    }
    if (sourceText.length > 8 * 1024 * 1024) {
      setState({ status: 'error', text: sourceText, version: '', error: 'this file is too large to format here' })
      return () => {
        live = false
      }
    }
    setState({ status: 'formatting', text: sourceText, version: '', error: '' })
    call('formatHcl', sourceText).then(
      (answer) => {
        if (live && ticket === seq.current) {
          setState({ status: 'formatted', text: answer?.text ?? sourceText, version: answer?.version || '', error: '' })
        }
      },
      (error) => {
        if (live && ticket === seq.current) {
          setState({ status: 'error', text: sourceText, version: '', error: messageOf(error) })
        }
      },
    )
    return () => {
      live = false
    }
  }, [sourceText, call, retryKey])
  return state
}

function HclDocPreview(props) {
  const { call, ctx } = props
  const addressInfo = useMemo(() => parseFileAddress(props.resourceAddress), [props.resourceAddress])
  const sessionId = addressInfo?.sessionId || props.sessionId || ''
  const filePath = addressInfo?.path || ''
  const [sourceText, setSourceText] = useState(() => decodePreviewContent(props.content))
  const [retryKey, setRetryKey] = useState(0)
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState(null)
  const [runInfo, setRunInfo] = useState(null)
  const [runNotice, setRunNotice] = useState('')
  const codeRef = useRef(null)
  const hasContent = props.content?.kind === 'bytes' || props.content?.kind === 'text'

  useEffect(() => {
    const next = decodePreviewContent(props.content)
    setSourceText((previous) => (previous === next ? previous : next))
  }, [props.content])

  const fmt = useFormattedHcl(sourceText, props.call, retryKey)
  const displayText = fmt.status === 'formatted' ? fmt.text : sourceText
  const statusLine =
    fmt.status === 'formatting'
      ? 'Formatting with Terraform…'
      : fmt.status === 'formatted'
        ? `Formatted with Terraform${fmt.version ? ' v' + fmt.version : ''} · read-only`
        : fmt.status === 'error'
          ? 'Terraform fmt failed · showing the source unformatted'
          : 'Read-only'

  useEffect(() => {
    if (!hasContent) return undefined
    props.scrollportRef?.(codeRef.current)
    return () => props.scrollportRef?.(null)
  }, [hasContent, runInfo])

  useEffect(() => {
    if (!job?.jobId || job.state !== 'running') return undefined
    let cancelled = false
    let timer
    const jobId = job.jobId
    const tick = async () => {
      try {
        const next = await call('planJob', jobId)
        if (cancelled) return
        if (next.state === 'running') {
          setJob((current) => (current && current.jobId === next.id ? next : current))
          timer = setTimeout(tick, 700)
          return
        }
        setJob((current) => (current && current.jobId === next.id ? next : current))
        if (next.state === 'done' && next.result?.info) {
          setRunInfo(next.result.info)
          setJob(null)
        }
      } catch (error) {
        if (!cancelled) {
          setJob((current) =>
            current && current.jobId === jobId
              ? { ...current, state: 'error', message: 'The plan job could not be checked.', error: messageOf(error) }
              : current,
          )
        }
      }
    }
    timer = setTimeout(tick, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [job?.jobId, job?.state, call])

  async function beginPlan() {
    if (job?.state === 'running') return
    if (!sessionId || !filePath) {
      setRunNotice('This preview could not resolve the file within the session.')
      return
    }
    setRunNotice('')
    setRunInfo(null)
    const pending = { state: 'running', jobId: null, message: 'Preparing the plan…', log: [] }
    setJob(pending)
    try {
      const workspace = await call('workspace', sessionId)
      const root = String(workspace.root || '')
        .replaceAll('\\', '/')
        .replace(/\/$/, '')
        .toLowerCase()
      let relativePath = String(filePath).replaceAll('\\', '/')
      if (relativePath.startsWith('/') && /^\/[A-Za-z]:\//.test(relativePath)) relativePath = relativePath.slice(1)
      if (relativePath.toLowerCase().startsWith(root + '/')) relativePath = relativePath.slice(root.length + 1)
      const moduleDir = relativePath.includes('/') ? relativePath.slice(0, relativePath.lastIndexOf('/')) : '.'
      const module =
        workspace.modules?.find((item) => item.dir === moduleDir) ||
        workspace.modules?.find((item) => item.dir.toLowerCase() === moduleDir.toLowerCase())
      if (!module) throw new Error('This file is not inside a Terraform module folder in this workspace.')
      const started = await call('startPlan', sessionId, module.dir, '')
      setJob((current) =>
        current === pending
          ? { ...pending, ...started, state: started.state || 'running', message: started.message || pending.message }
          : current,
      )
    } catch (error) {
      setJob((current) =>
        current === pending ? { ...pending, state: 'error', message: 'The plan could not start.', error: messageOf(error) } : current,
      )
    }
  }

  async function cancelPlanJob() {
    if (!job?.jobId || job.state !== 'running') return
    try {
      await call('cancelPlan', job.jobId)
      setJob((current) => (current ? { ...current, message: 'Cancelling the plan…' } : current))
    } catch (error) {
      setJob((current) => (current ? { ...current, state: 'error', error: messageOf(error) } : current))
    }
  }

  function backToSource() {
    if (runInfo?.id) call('closePlan', runInfo.id).catch(() => {})
    setRunInfo(null)
    setJob(null)
    setRunNotice('')
  }

  function openHclBlock(relativePath, line) {
    const right = ctx?.get?.('sidebarRight')
    if (!right || typeof right.openResource !== 'function') return
    try {
      right.openResource(fileAddress(sessionId, relativePath), { params: { line } })
    } catch {
      // the current preview stays usable if the tab service refuses the open
    }
  }

  if (runInfo) {
    return h(
      'div',
      { className: 'tfv-root tfv-doc' },
      h(
        'div',
        { className: 'tfv-docbar' },
        h(TerraformLogo, { size: 17 }),
        h(
          'div',
          { className: 'tfv-docbar-main' },
          h('div', { className: 'tfv-docbar-title' }, 'Terraform plan'),
          h('div', { className: 'tfv-docbar-sub', title: runInfo.summary }, `${runInfo.rows?.length ?? 0} resources · ${runInfo.summary}`),
        ),
        h('button', { type: 'button', className: 'tfv-btn small', onClick: backToSource }, 'Back to HCL'),
      ),
      h(PlanView, {
        info: runInfo,
        snapshot: null,
        call,
        sessionId,
        onBack: undefined,
        onOpenTf: openHclBlock,
        onReload: undefined,
        onComparePlan: () => {},
        hideBar: true,
      }),
    )
  }

  return h(
    'div',
    { className: 'tfv-root tfv-doc' },
    h(
      'div',
      { className: 'tfv-docbar' },
      h(TerraformLogo, { size: 17 }),
      h(
        'div',
        { className: 'tfv-docbar-main' },
        h('div', { className: 'tfv-docbar-title' }, 'Terraform HCL'),
        h('div', { className: 'tfv-docbar-sub' }, statusLine),
      ),
      fmt.status === 'formatting' ? h(Spinner) : null,
      fmt.status === 'formatted'
        ? h('span', { className: 'tfv-docbar-badge' }, 'formatted')
        : null,
      hasContent
        ? h(
            'button',
            {
              type: 'button',
              className: 'tfv-btn small',
              disabled: job?.state === 'running' || !sessionId || !filePath,
              title: "Run terraform plan in this file's module",
              onClick: () => void beginPlan(),
            },
            job?.state === 'running' ? 'Planning…' : 'Run plan',
          )
        : null,
      hasContent ? h(CopyButton, { getText: () => displayText, label: 'Copy', onError: setNotice }) : null,
    ),
    runNotice ? h('div', { className: 'tfv-doc-notice tfv-callout error' }, runNotice) : null,
    job
      ? h(
          'div',
          { className: 'tfv-doc-run tfv-run' },
          h(
            'div',
            { className: 'tfv-job-msg', role: 'status' },
            job.state === 'running' ? h(Spinner) : null,
            h('span', { className: job.state === 'error' ? 'tfv-error' : '' }, job.message || 'Working…'),
          ),
          job.error ? h('div', { className: 'tfv-error' }, job.error) : null,
          job.log?.length
            ? h(
                'details',
                { open: job.state === 'error' },
                h('summary', { className: 'tfv-smallcaps' }, `Log (${job.log.length})`),
                h('pre', { className: 'tfv-log' }, job.log.join('\n')),
              )
            : null,
          h(
            'div',
            { className: 'tfv-run-actions' },
            job.state === 'running'
              ? h('button', { type: 'button', className: 'tfv-btn', onClick: () => void cancelPlanJob() }, 'Cancel')
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'tfv-btn small',
                    onClick: () => {
                      setJob(null)
                      setRunNotice('')
                    },
                  },
                  'Close',
                ),
          ),
        )
      : null,
    fmt.status === 'error'
      ? h(
          'div',
          { className: 'tfv-doc-notice tfv-callout warn' },
          h('span', null, `Could not format with Terraform: ${fmt.error}.`),
          h(
            'button',
            { type: 'button', className: 'tfv-link-btn', onClick: () => setRetryKey((value) => value + 1) },
            'Retry',
          ),
        )
      : null,
    notice ? h('div', { className: 'tfv-doc-notice tfv-callout error' }, notice) : null,
    !hasContent
      ? h(CenterMessage, null, h(Spinner), h('span', null, 'Reading the Terraform file…'))
      : h(
          'div',
          {
            ref: codeRef,
            className: `tfv-code-area tfv-doc-scroll${props.wrap ? ' tfv-wrap' : ''}`,
            tabIndex: 0,
            role: 'region',
            'aria-label': 'Formatted Terraform source',
          },
          h(CodeLines, { text: displayText, language: 'hcl' }),
        ),
  )
}

function PlanCodeView({ planId, call, wrap }) {
  const [state, setState] = useState({ status: 'loading', text: '', kind: 'text' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setState({ status: 'loading', text: '', kind: 'text' })
    call('planCode', planId).then(
      (raw) => {
        if (!live) return
        let text = raw?.text ?? ''
        let kind = raw?.kind === 'json' ? 'json' : 'text'
        if (kind === 'json') {
          try {
            text = JSON.stringify(JSON.parse(text), null, 2)
          } catch {
            kind = 'text'
          }
        }
        setState({ status: 'ready', text, kind })
      },
      (error) => {
        if (live) setState({ status: 'error', error: messageOf(error), text: '', kind: 'text' })
      },
    )
    return () => {
      live = false
    }
  }, [planId, attempt, call])

  if (state.status === 'loading') {
    return h(CenterMessage, null, h(Spinner), h('span', null, 'Reading the Terraform plan code…'))
  }
  if (state.status === 'error') {
    return h(
      CenterMessage,
      null,
      h('strong', null, 'Could not read the plan code'),
      h('div', { className: 'tfv-error' }, state.error),
      h('button', { type: 'button', className: 'tfv-btn', onClick: () => setAttempt((value) => value + 1) }, 'Try again'),
    )
  }
  return h(
    React.Fragment,
    null,
    h(
      'div',
      { className: 'tfv-code-caption' },
      state.kind === 'json'
        ? 'Plan JSON · sensitive values masked'
        : 'Terraform text plan',
    ),
    h(
      'div',
      {
        className: `tfv-code-area tfv-doc-scroll${wrap ? ' tfv-wrap' : ''}`,
        tabIndex: 0,
        role: 'region',
        'aria-label': 'Terraform plan code',
      },
      h(CodeLines, { text: state.text, language: state.kind }),
    ),
  )
}

function PlanDocPreview(props) {
  const { call, ctx } = props
  const address = useMemo(() => parseFileAddress(props.resourceAddress), [props.resourceAddress])
  const sessionId = address?.sessionId || props.sessionId || ''
  const path = address?.path || ''
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState({ status: 'loading' })
  const [mode, setMode] = useState('overview')
  const [screen, setScreen] = useState('plan')
  const [snapshot, setSnapshot] = useState(null)
  const [compareState, setCompareState] = useState({ status: 'idle' })
  const [notice, setNotice] = useState('')
  const planIdRef = useRef(null)
  const compareIdRef = useRef(null)

  useEffect(() => {
    let live = true
    if (!sessionId || !path) {
      setState({ status: 'error', error: 'This preview could not resolve the file path for this session.', retryable: false })
      return () => {
        live = false
      }
    }
    setState({ status: 'loading' })
    setMode('overview')
    setScreen('plan')
    setCompareState({ status: 'idle' })
    setNotice('')
    setSnapshot(null)
    call('readPlan', sessionId, path).then(
      (info) => {
        if (!live) {
          call('closePlan', info.id).catch(() => {})
          return
        }
        planIdRef.current = info.id
        setState({ status: 'ready', info })
        call('workspace', sessionId).then(
          (next) => {
            if (live) setSnapshot(next)
          },
          () => {},
        )
      },
      (error) => {
        if (live) setState({ status: 'error', error: messageOf(error), retryable: true })
      },
    )
    return () => {
      live = false
      if (planIdRef.current) {
        const id = planIdRef.current
        planIdRef.current = null
        call('closePlan', id).catch(() => {})
      }
    }
  }, [sessionId, path, props.content, attempt, call])

  useEffect(
    () => () => {
      if (compareIdRef.current) {
        const id = compareIdRef.current
        compareIdRef.current = null
        call('closePlan', id).catch(() => {})
      }
    },
    [call],
  )

  async function compareWith(info, pathB) {
    if (compareIdRef.current) {
      const old = compareIdRef.current
      compareIdRef.current = null
      call('closePlan', old).catch(() => {})
    }
    setScreen('compare')
    setCompareState({ status: 'loading', bPath: pathB })
    setNotice('')
    try {
      const bInfo = await call('readPlan', sessionId, pathB)
      compareIdRef.current = bInfo.id
      const comparison = await call('compare', info.id, bInfo.id)
      setCompareState({ status: 'ready', ...comparison, bInfo })
    } catch (error) {
      setCompareState({ status: 'error', bPath: pathB, error: messageOf(error) })
    }
  }

  function backToPlan() {
    if (compareIdRef.current) {
      const old = compareIdRef.current
      compareIdRef.current = null
      call('closePlan', old).catch(() => {})
    }
    setCompareState({ status: 'idle' })
    setScreen('plan')
  }

  function openHcl(relativePath, line) {
    const right = ctx?.get?.('sidebarRight')
    if (!right || typeof right.openResource !== 'function') {
      setNotice('The right-sidebar service is not available to open the HCL block.')
      return
    }
    try {
      right.openResource(fileAddress(sessionId, relativePath), { params: { line } })
    } catch (error) {
      setNotice(messageOf(error))
    }
  }

  const info = state.info
  const loading = h(
    'div',
    { className: 'tfv-root tfv-doc' },
    h(
      'div',
      { className: 'tfv-docbar' },
      h(TerraformLogo, { size: 17 }),
      h('div', { className: 'tfv-docbar-main' }, h('div', { className: 'tfv-docbar-title' }, 'Terraform plan'), h('div', { className: 'tfv-docbar-sub' }, 'Reading the plan…')),
    ),
    h(CenterMessage, null, h(Spinner), h('span', null, 'Reading the plan. A missing Terraform version may be downloaded first.')),
  )
  if (state.status === 'loading') return loading
  if (state.status === 'error') {
    return h(
      'div',
      { className: 'tfv-root tfv-doc' },
      h(
        'div',
        { className: 'tfv-docbar' },
        h(TerraformLogo, { size: 17 }),
        h('div', { className: 'tfv-docbar-main' }, h('div', { className: 'tfv-docbar-title' }, 'Terraform plan'), h('div', { className: 'tfv-docbar-sub' }, 'Could not read this plan')),
      ),
      h(
        CenterMessage,
        null,
        h('strong', null, 'Could not read this plan'),
        h('div', { className: 'tfv-error' }, state.error),
        state.retryable ? h('button', { type: 'button', className: 'tfv-btn', onClick: () => setAttempt((value) => value + 1) }, 'Try again') : null,
      ),
    )
  }
  if (screen === 'compare') {
    return h(
      'div',
      { className: 'tfv-root tfv-doc' },
      h(CompareView, {
        planInfo: info,
        compareState,
        onBackToPlan: backToPlan,
        onBackHome: undefined,
        onRetry: () => void compareWith(info, compareState.bPath),
      }),
    )
  }
  return h(
    'div',
    { className: 'tfv-root tfv-doc' },
    h(
      'div',
      { className: 'tfv-docbar' },
      h(TerraformLogo, { size: 17 }),
      h(
        'div',
        { className: 'tfv-docbar-main' },
        h('div', { className: 'tfv-docbar-title' }, 'Terraform plan'),
        h('div', { className: 'tfv-docbar-sub', title: info.summary }, `${info.rows?.length ?? 0} resources · ${info.summary}`),
      ),
      h(
        'div',
        { className: 'tfv-seg', role: 'group', 'aria-label': 'Terraform plan view' },
        h(
          'button',
          { type: 'button', 'aria-pressed': mode === 'overview', onClick: () => setMode('overview') },
          'Overview',
        ),
        h(
          'button',
          { type: 'button', 'aria-pressed': mode === 'code', onClick: () => setMode('code') },
          'Code',
        ),
      ),
    ),
    notice ? h('div', { className: 'tfv-doc-notice tfv-callout error' }, notice) : null,
    mode === 'overview'
      ? h(PlanView, {
          info,
          snapshot,
          call,
          sessionId,
          onBack: undefined,
          onOpenTf: openHcl,
          onReload: undefined,
          onComparePlan: (target, pathB) => void compareWith(target, pathB),
          hideBar: true,
        })
      : h(PlanCodeView, { planId: info.id, call, wrap: props.wrap }),
  )
}

class PreviewErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    console.error('dsh-terraform-viewer: preview failed to render', error)
  }

  render() {
    if (this.state.error) {
      return h(
        'div',
        { className: 'tfv-root tfv-doc' },
        h(
          'div',
          { className: 'tfv-docbar' },
          h(TerraformLogo, { size: 17 }),
          h(
            'div',
            { className: 'tfv-docbar-main' },
            h('div', { className: 'tfv-docbar-title' }, 'Terraform preview'),
            h('div', { className: 'tfv-docbar-sub' }, 'This preview failed to render'),
          ),
        ),
        h(
          CenterMessage,
          null,
          h('strong', null, 'Terraform preview error'),
          h('div', { className: 'tfv-error' }, String(this.state.error?.message ?? this.state.error)),
          h(
            'button',
            { type: 'button', className: 'tfv-btn', onClick: () => this.setState({ error: null }) },
            'Try again',
          ),
        ),
      )
    }
    return this.props.children
  }
}

function bindPreview(ctx, Component) {
  const call = makeCall(ctx)
  return function TerraformDocumentPreview(props) {
    return h(PreviewErrorBoundary, null, h(Component, { ...props, call, ctx }))
  }
}

function injectStyles() {
  const existing = document.getElementById('dsh-terraform-viewer-styles')
  if (existing) {
    existing.textContent = CSS
    return
  }
  const style = document.createElement('style')
  style.id = 'dsh-terraform-viewer-styles'
  style.textContent = CSS
  document.head.appendChild(style)
}

const inject = ['slots', 'remote', 'documentPreviews']

const DOCUMENT_PREVIEWS = [
  {
    id: 'dsh-terraform-viewer/hcl',
    title: () => 'Terraform HCL',
    extensions: ['tf', 'tofu', 'tfvars'],
    binaryExtensions: [],
    loading: 'bytes-complete',
    wrap: true,
    component: HclDocPreview,
  },
  {
    id: 'dsh-terraform-viewer/plan',
    title: () => 'Terraform plan',
    extensions: ['tfplan', 'tfplan.json', 'tfplan.txt', 'plan.json', 'plan.txt'],
    binaryExtensions: ['tfplan'],
    loading: 'bytes-complete',
    wrap: true,
    component: PlanDocPreview,
  },
]

async function apply(ctx) {
  const disposeRemote = await ctx.remote.$mount(CONTRIBUTION)
  ctx.effect(() => disposeRemote, 'terraform-viewer: remote contribution')
  injectStyles()
  console.info('dsh-terraform-viewer: client mounted, registering document previews')
  for (const preview of DOCUMENT_PREVIEWS) {
    ctx.effect(
      () =>
        ctx.documentPreviews.register({
          id: preview.id,
          extensions: preview.extensions,
          binaryExtensions: preview.binaryExtensions,
          priority: 'extension',
          title: preview.title,
          loading: preview.loading,
          wrap: preview.wrap,
        }),
      `terraform-viewer: ${preview.id} metadata`,
    )
    ctx.effect(
      () =>
        ctx.slots.inject('sidebar.right.tab.document', () =>
          ctx.slots.register(
            { name: 'sidebar.right.tab.document', key: preview.id },
            bindPreview(ctx, preview.component),
          ),
        ),
      `terraform-viewer: ${preview.id} body`,
    )
  }
  ctx.effect(
    () =>
      ctx.slots.register(
        {
          name: 'sidebar.right.pane.tab.title',
          key: '@deepseek-ai/dsh-client-ui-sidebar-documentpreview',
          priority: -10,
        },
        DocumentTabTitle,
      ),
    'terraform-viewer: Terraform document tab title',
  )
}

export { apply, inject }
