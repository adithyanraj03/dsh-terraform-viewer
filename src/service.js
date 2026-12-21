// Host-side operations behind the Terraform sidebar tab. Everything that
// touches a file system, a plan value or a Terraform child process lives here.

import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { comparePlans, decodeText, looksLikeBinaryPlan, parsePlan } from '../lib/plan-core.js'
import { inspectBinaryPlan } from '../lib/tfplan.js'
import {
  PlanStore,
  detailFor,
  getOutputs,
  markdownFor,
  planInfo,
  planCodeFor,
  summaryFor,
} from './plan-view.js'
import {
  formatHcl,
  readRuntimeSummary,
  runPlan,
  showJsonPlan,
} from './terraform.js'
import {
  findBlocks,
  readTf,
  saveTf,
  resolveInRoot,
  scanWorkspace,
  toPosix,
} from './workspace.js'

const MAX_PLAN_BYTES = 150 * 1024 * 1024
const JOB_LOG_LINES = 160
const JOB_KEEP_MS = 10 * 60_000

const messageOf = (error) => (error instanceof Error ? error.message : String(error))

/**
 * A workspace can change while another plan is running. The host resolves the
 * session's cwd at call time, the same way dsh's own session UI does.
 */
export function cwdForSession(sessions, sessionId, fallback) {
  if (typeof sessionId !== 'string' || !sessionId) return fallback
  try {
    const cwd = sessions?.get?.(sessionId)?.header?.cwd
    return typeof cwd === 'string' && cwd ? cwd : fallback
  } catch {
    return fallback
  }
}

export function createService({
  getSessions = () => undefined,
  fallbackCwd = process.cwd(),
  config = {},
} = {}) {
  const plans = new PlanStore()
  const jobs = new Map()

  async function rootFor(sessionId) {
    const root = resolve(cwdForSession(getSessions(), sessionId, fallbackCwd))
    let st
    try {
      st = await stat(root)
    } catch {
      throw new Error(`The session workspace could not be read: ${root}`)
    }
    if (!st.isDirectory()) throw new Error(`The session workspace is not a folder: ${root}`)
    return root
  }

  async function addPlan({ plan, label, detail, path, source, root, raw }) {
    const view = plans.add({ plan, label, detail, path, source, root, raw })
    return planInfo(view)
  }

  async function workspace(sessionId) {
    const root = await rootFor(sessionId)
    const scanned = await scanWorkspace(root)
    return { ...scanned, runtime: await readRuntimeSummary(config) }
  }

  async function readTfFile(sessionId, relativePath) {
    const root = await rootFor(sessionId)
    return readTf(root, relativePath)
  }

  async function writeTfFile(sessionId, relativePath, text) {
    const root = await rootFor(sessionId)
    return saveTf(root, relativePath, text)
  }

  async function readPlan(sessionId, relativePath) {
    const root = await rootFor(sessionId)
    const absolute = resolveInRoot(root, relativePath)
    const st = await stat(absolute)
    if (!st.isFile()) throw new Error('That plan path is not a file.')
    if (st.size > MAX_PLAN_BYTES) {
      throw new Error(`the file is ${Math.round(st.size / 1024 / 1024)} MB; the limit is ${MAX_PLAN_BYTES / 1024 / 1024} MB`)
    }
    const bytes = await readFile(absolute)
    const t0 = Date.now()
    let plan
    let source = 'file'
    let detail
    let raw
    if (looksLikeBinaryPlan(bytes)) {
      const info = inspectBinaryPlan(bytes)
      const { json, binary } = await showJsonPlan(absolute, info, { config })
      plan = parsePlan(json, 'json')
      raw = { kind: 'json', text: json }
      source = 'binary'
      detail = `${binary.name}${binary.version ? ` v${binary.version}` : ''} · ${info.flavor}${info.version ? ` ${info.version}` : ''}`
      plan.notes.unshift(
        `Read with ${basename(binary.cmd)} show -json${info.version ? ` (the plan was written by ${info.flavor === 'opentofu' ? 'OpenTofu' : info.flavor === 'terraform' ? 'Terraform' : 'a tool'} ${info.version})` : ''}.`,
      )
    } else {
      const text = decodeText(bytes)
      if (!text.trim()) throw new Error('The file is empty.')
      plan = parsePlan(text)
      raw = { kind: plan.source === 'json' ? 'json' : 'text', text }
    }
    plan.ms = Date.now() - t0
    return addPlan({
      plan,
      label: basename(relativePath),
      detail,
      path: relativePath,
      source,
      root,
      raw,
    })
  }

  function requirePlan(planId) {
    const view = plans.get(planId)
    if (!view) throw new Error('This plan is no longer loaded. Open the file again.')
    return view
  }

  function detail(planId, index, drift, reveals) {
    return detailFor(requirePlan(planId), Number(index), Boolean(drift), reveals)
  }

  function outputs(planId, reveals) {
    return getOutputs(requirePlan(planId), reveals)
  }

  function copyMarkdown(planId) {
    return markdownFor(requirePlan(planId))
  }

  function copySummary(planId) {
    return summaryFor(requirePlan(planId))
  }

  function planCode(planId) {
    return planCodeFor(requirePlan(planId))
  }

  async function formatHclText(text) {
    return formatHcl(text, { config })
  }

  async function blockMatches(sessionId, address) {
    const root = await rootFor(sessionId)
    return findBlocks(root, address)
  }

  async function compare(planIdA, planIdB) {
    const a = requirePlan(planIdA)
    const b = requirePlan(planIdB)
    return { a: a.label, b: b.label, ...comparePlans(a.plan, b.plan) }
  }

  function pushJobLog(job, line) {
    if (typeof line !== 'string' || !line.trim()) return
    job.log.push(line.length > 2000 ? `${line.slice(0, 1997)}…` : line)
    if (job.log.length > JOB_LOG_LINES) job.log.shift()
  }

  async function startPlan(sessionId, moduleDir, varFileRel) {
    const root = await rootFor(sessionId)
    const relativeDir = toPosix(moduleDir || '.') || '.'
    const dir = resolveInRoot(root, relativeDir)
    const scanned = await scanWorkspace(root)
    const module = scanned.modules.find((m) => m.dir === relativeDir)
    if (!module) throw new Error('This folder has no .tf files to plan.')

    let varFile
    if (typeof varFileRel === 'string' && varFileRel) {
      varFile = resolveInRoot(root, varFileRel)
      if (!/\.tfvars(?:\.json)?$/i.test(varFile)) throw new Error('Choose a .tfvars file.')
      const st = await stat(varFile)
      if (!st.isFile()) throw new Error('The selected .tfvars file no longer exists.')
    }

    const controller = new AbortController()
    const job = {
      id: randomUUID(),
      state: 'running',
      step: 'starting',
      message: 'Starting the plan…',
      log: [],
      startedAt: Date.now(),
      finishedAt: undefined,
      error: undefined,
      result: undefined,
      controller,
      cancelled: false,
    }
    jobs.set(job.id, job)

    void (async () => {
      try {
        const outcome = await runPlan(dir, {
          config,
          varFile,
          signal: controller.signal,
          log: (line) => pushJobLog(job, line),
          onStep: (step, text) => {
            job.step = step
            job.message = text
            pushJobLog(job, text)
          },
        })
        job.step = 'parse'
        job.message = 'Parsing the plan…'
        const plan = outcome.text !== undefined ? parsePlan(outcome.text) : parsePlan(outcome.json, 'json')
        const raw = outcome.text !== undefined
          ? { kind: plan.source === 'json' ? 'json' : 'text', text: outcome.text }
          : { kind: 'json', text: outcome.json }
        plan.notes.unshift(`Planned in ${relativeDir === '.' ? 'the workspace root' : relativeDir}.`)
        if (outcome.textFallback) {
          plan.notes.unshift('Terraform could not write a binary plan file here, so this is its text plan output.')
        }
        plan.ms = Date.now() - job.startedAt
        const label = relativeDir === '.' ? `${scanned.name} plan` : `${relativeDir} plan`
        const info = await addPlan({
          plan,
          label,
          detail: `${outcome.binary.name}${outcome.binary.version ? ` v${outcome.binary.version}` : ''} · ${new Date().toLocaleTimeString()}`,
          path: undefined,
          source: 'run',
          root,
          raw,
        })
        job.result = { planId: info.id, info }
        job.state = 'done'
        job.message = 'Plan ready.'
        job.finishedAt = Date.now()
      } catch (error) {
        if (job.cancelled || error?.name === 'AbortError' || error?.cancelled === true) {
          job.state = 'cancelled'
          job.message = 'Plan cancelled.'
        } else {
          job.state = 'error'
          job.message = 'The plan did not complete.'
          job.error = messageOf(error)
          if (typeof error?.stderr === 'string' && error.stderr.trim()) pushJobLog(job, error.stderr.trim().slice(-4000))
        }
        job.finishedAt = Date.now()
      } finally {
        job.controller = undefined
        const timer = setTimeout(() => {
          if (jobs.get(job.id)?.state !== 'running') jobs.delete(job.id)
        }, JOB_KEEP_MS)
        timer.unref?.()
      }
    })()

    return { jobId: job.id, state: job.state, step: job.step, message: job.message }
  }

  function planJob(jobId) {
    const job = jobs.get(jobId)
    if (!job) throw new Error('That plan job has expired.')
    return {
      id: job.id,
      state: job.state,
      step: job.step,
      message: job.message,
      log: job.log.slice(-40),
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
      result: job.state === 'done' ? job.result : undefined,
    }
  }

  function cancelPlan(jobId) {
    const job = jobs.get(jobId)
    if (!job) throw new Error('That plan job has expired.')
    if (job.state !== 'running') return { jobId: job.id, state: job.state }
    job.cancelled = true
    job.controller?.abort()
    return { jobId: job.id, state: 'cancelling' }
  }

  function closePlan(planId) {
    plans.remove(planId)
    return { ok: true }
  }

  function dispose() {
    for (const job of jobs.values()) {
      if (job.state === 'running') {
        job.cancelled = true
        job.controller?.abort()
      }
    }
    plans.clear()
  }

  return {
    workspace,
    readTf: readTfFile,
    saveTf: writeTfFile,
    readPlan,
    detail,
    outputs,
    copyMarkdown,
    copySummary,
    planCode,
    formatHcl: formatHclText,
    compare,
    blockMatches,
    startPlan,
    planJob,
    cancelPlan,
    closePlan,
    dispose,
  }
}
