import * as React from 'react'
import { CSS } from './styles.js'
import { Compartment, EditorState } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { search, searchKeymap } from '@codemirror/search'
import { tags } from '@lezer/highlight'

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
  ['saveTf', ['sessionId', 'path', 'text']],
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

const HCL_KEYWORDS = [
  'resource', 'data', 'module', 'variable', 'output', 'locals', 'provider',
  'terraform', 'backend', 'required_providers', 'required_version', 'lifecycle',
  'dynamic', 'depends_on', 'count', 'for_each', 'source', 'version', 'type',
  'default', 'description', 'sensitive', 'nullable', 'validation', 'precondition',
  'postcondition', 'condition', 'error_message', 'for', 'in', 'if', 'jsonencode',
  'templatefile', 'file', 'filebase64', 'lookup', 'merge', 'concat', 'tomap',
  'tolist', 'toset', 'try', 'can', 'each', 'self', 'path',
]
const HCL_COMPLETION_OPTIONS = HCL_KEYWORDS.map((label) => ({ label, type: 'keyword' }))

const hclLanguage = StreamLanguage.define({
  startState: () => ({}),
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.peek() === '#') {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match('//')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/"(?:\\.|[^"\\])*"/)) return 'string'
    if (stream.match(/\b\d+(?:\.\d+)?\b/)) return 'number'
    if (stream.match(/[A-Za-z_][\w-]*/)) {
      const word = stream.current()
      if (word === 'true' || word === 'false' || word === 'null') return 'atom'
      return HCL_KEYWORDS.includes(word) ? 'keyword' : 'variableName'
    }
    stream.next()
    return null
  },
  languageData: { commentTokens: { line: '#' } },
})

const hclHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--tfv-brand, #4c86d9)' },
  { tag: tags.string, color: 'var(--tfv-change, #b7791f)' },
  { tag: tags.comment, color: 'var(--tfv-muted, #888)', fontStyle: 'italic' },
  { tag: tags.number, color: 'var(--tfv-add, #3c9a5f)' },
  { tag: tags.atom, color: 'var(--tfv-brand, #4c86d9)' },
])

const hclEditorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'transparent',
    color: 'var(--dsw-alias-label-primary, inherit)',
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
    fontSize: '12px',
    lineHeight: '1.55',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '6px 0 16px',
    caretColor: 'var(--dsw-alias-label-primary, inherit)',
  },
  '.cm-line': { padding: '0 10px 0 6px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--tfv-muted, #888)',
    paddingLeft: '4px',
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, currentColor 4%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-primary, inherit)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-tooltip': {
    backgroundColor: 'var(--dsw-alias-bg-overlay, #222)',
    color: 'var(--dsw-alias-label-primary, inherit)',
    border: '1px solid var(--tfv-border, #555)',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--tfv-brand, #4c86d9)',
    color: 'var(--dsw-alias-label-primary-foreground, #fff)',
  },
  '.cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--tfv-brand, #4c86d9) 30%, transparent) !important' },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--tfv-brand, #4c86d9) 36%, transparent) !important' },
  '.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--tfv-brand, #4c86d9) 22%, transparent)' },
})

function hclCompletions(context) {
  const word = context.matchBefore(/[A-Za-z_][\w-]*$/)
  if (!word || (word.from === word.to && !context.explicit)) return null
  return { from: word.from, options: HCL_COMPLETION_OPTIONS, validFor: /^[\w-]*$/ }
}

/**
 * CodeMirror 6 editor for HCL drafts. CodeMirror supplies the bracket
 * auto-closing/matching, history, indentation and completion popup; grammar
 * colors come from the same token classes as the read-only preview.
 */
function HclEditor({ value, onChange, onSave, wrap }) {
  const hostRef = useRef(null)
  const viewRef = useRef(null)
  const wrapRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)

  useEffect(() => {
    onChangeRef.current = onChange
    onSaveRef.current = onSave
  })

  useEffect(() => {
    const wrapCompartment = new Compartment()
    wrapRef.current = wrapCompartment
    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          drawSelection(),
          dropCursor(),
          history(),
          bracketMatching(),
          closeBrackets(),
          autocompletion({ override: [hclCompletions] }),
          indentUnit.of('  '),
          EditorState.tabSize.of(2),
          hclLanguage,
          syntaxHighlighting(hclHighlightStyle),
          hclEditorTheme,
          search({ top: true }),
          wrapCompartment.of(wrap ? EditorView.lineWrapping : []),
          EditorView.contentAttributes.of({ 'aria-label': 'Edit Terraform HCL' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          }),
          keymap.of([
            { key: 'Mod-s', run: () => { onSaveRef.current(view.state.doc.toString()); return true } },
            ...closeBracketsKeymap,
            ...completionKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
          ]),
        ],
      }),
      parent: hostRef.current,
    })
    viewRef.current = view
    view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
      wrapRef.current = null
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current !== value) view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (view && wrapRef.current) {
      view.dispatch({
        effects: wrapRef.current.reconfigure(wrap ? EditorView.lineWrapping : []),
      })
    }
  }, [wrap])

  return h('div', { className: 'tfv-code-editor', ref: hostRef })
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
  const { call } = props
  const addressInfo = useMemo(() => parseFileAddress(props.resourceAddress), [props.resourceAddress])
  const sessionId = addressInfo?.sessionId || props.sessionId || ''
  const filePath = addressInfo?.path || ''
  const [sourceText, setSourceText] = useState(() => decodePreviewContent(props.content))
  const [retryKey, setRetryKey] = useState(0)
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [initialDraft, setInitialDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [draftFormatting, setDraftFormatting] = useState(false)
  const codeRef = useRef(null)
  const hasContent = props.content?.kind === 'bytes' || props.content?.kind === 'text'

  useEffect(() => {
    const next = decodePreviewContent(props.content)
    setSourceText((previous) => (previous === next ? previous : next))
  }, [props.content])

  const fmt = useFormattedHcl(sourceText, call, retryKey)
  const formattedText = fmt.status === 'formatted' ? fmt.text : sourceText
  const dirty = editing && draft !== initialDraft
  const formatStatus =
    fmt.status === 'formatting'
      ? 'Formatting with Terraform…'
      : fmt.status === 'formatted'
        ? `Formatted with Terraform${fmt.version ? ' v' + fmt.version : ''}`
        : fmt.status === 'error'
          ? 'Terraform fmt failed · showing the source unformatted'
          : ''
  const statusLine = editing
    ? dirty
      ? 'Editing · unsaved changes'
      : 'Editing · Save writes to disk'
    : formatStatus
  const canEdit = hasContent && Boolean(sessionId && filePath)
  const saveDisabled = saving || !dirty

  useEffect(() => {
    if (!hasContent) return undefined
    props.scrollportRef?.(codeRef.current)
    return () => props.scrollportRef?.(null)
  }, [hasContent, editing])

  function startEditing() {
    const value = (fmt.status === 'formatted' ? fmt.text : sourceText).replace(/\r\n?/g, '\n')
    setDraft(value)
    setInitialDraft(value)
    setNotice('')
    setEditing(true)
  }

  function cancelEditing() {
    setEditing(false)
    setDraft('')
    setInitialDraft('')
    setNotice('')
  }

  async function saveDraft(text = draft) {
    const nextText = typeof text === 'string' ? text : draft
    if (saving || !editing || nextText === initialDraft) return
    setSaving(true)
    setNotice('')
    try {
      await call('saveTf', sessionId, filePath, nextText)
      setSourceText(nextText)
      setEditing(false)
      setDraft('')
      setInitialDraft('')
      setRetryKey((value) => value + 1)
    } catch (error) {
      setNotice(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  async function formatDraft() {
    if (draftFormatting) return
    setDraftFormatting(true)
    setNotice('')
    try {
      const answer = await call('formatHcl', draft)
      setDraft((answer?.text ?? draft).replace(/\r\n?/g, '\n'))
    } catch (error) {
      setNotice(`Could not format the draft: ${messageOf(error)}`)
    } finally {
      setDraftFormatting(false)
    }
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
      !editing && fmt.status === 'formatting' ? h(Spinner) : null,
      !editing && fmt.status === 'formatted'
        ? h('span', { className: 'tfv-docbar-badge' }, 'formatted')
        : null,
      !editing && hasContent
        ? h(CopyButton, { getText: () => formattedText, label: 'Copy', onError: setNotice })
        : null,
      !editing && canEdit
        ? h('button', { type: 'button', className: 'tfv-btn small', onClick: startEditing }, 'Edit')
        : null,
      editing
        ? h(
            React.Fragment,
            null,
            h('button', { type: 'button', className: 'tfv-btn small', disabled: saving, onClick: cancelEditing }, 'Cancel'),
            h(
              'button',
              {
                type: 'button',
                className: 'tfv-btn small',
                disabled: draftFormatting || saving,
                onClick: () => void formatDraft(),
              },
              draftFormatting ? 'Formatting…' : 'Format',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'tfv-btn small main',
                disabled: saveDisabled,
                onClick: () => void saveDraft(),
              },
              saving ? 'Saving…' : 'Save',
            ),
          )
        : null,
    ),
    fmt.status === 'error' && !editing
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
      : editing
        ? h(HclEditor, {
            value: draft,
            wrap: props.wrap,
            onChange: setDraft,
            onSave: (text) => void saveDraft(text),
          })
        : h(
            'div',
            {
              ref: codeRef,
              className: `tfv-code-area tfv-doc-scroll${props.wrap ? ' tfv-wrap' : ''}`,
              tabIndex: 0,
              role: 'region',
              'aria-label': 'Formatted Terraform source',
            },
            h(CodeLines, { text: formattedText, language: 'hcl' }),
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
