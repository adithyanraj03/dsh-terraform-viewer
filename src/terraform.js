// Terraform runtime management and process execution.
//
// This module intentionally has no dependency on DSH or VS Code. It resolves a
// system Terraform when suitable, otherwise installs an exact official release
// under DSH_HOME (never inside this package), and runs only argument-array
// commands without a shell.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, delimiter, join, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { inflateRawSync } from 'node:zlib'

/** The default is pinned so a plan does not silently change tool version. */
export const DEFAULT_TERRAFORM_VERSION = '1.17.3'
export const DEFAULT_OPENTOFU_VERSION = '1.13.12'

const SAFE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024
const MAX_LOG_LINES = 160
const DEFAULT_SHOW_TIMEOUT_MS = 60_000
const DEFAULT_PLAN_TIMEOUT_MS = 15 * 60_000
const DEFAULT_INIT_TIMEOUT_MS = 10 * 60_000

const BASE_ENV = {
  CHECKPOINT_DISABLE: '1',
  TF_IN_AUTOMATION: '1',
  TF_INPUT: '0',
  NO_COLOR: '1',
}

export function dataDirectory(config = {}, env = process.env) {
  if (typeof config.dataDir === 'string' && config.dataDir.trim()) return resolve(config.dataDir)
  if (typeof env.DSH_TERRAFORM_VIEWER_HOME === 'string' && env.DSH_TERRAFORM_VIEWER_HOME.trim()) {
    return resolve(env.DSH_TERRAFORM_VIEWER_HOME)
  }
  return join(env.DSH_HOME || join(homedir(), '.dsh'), 'terraform-viewer')
}

export function platformName(platform = process.platform) {
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : platform
}

export function architectureName(arch = process.arch) {
  return arch === 'x64' ? 'amd64' : arch === 'ia32' ? '386' : arch
}

export function managedTerraformPath(version, config = {}, env = process.env) {
  const exe = process.platform === 'win32' ? 'terraform.exe' : 'terraform'
  return join(
    dataDirectory(config, env),
    'terraform',
    version,
    `${platformName()}_${architectureName()}`,
    exe,
  )
}

export function managedTofuPath(version, config = {}, env = process.env) {
  const exe = process.platform === 'win32' ? 'tofu.exe' : 'tofu'
  return join(
    dataDirectory(config, env),
    'tofu',
    version,
    `${platformName()}_${architectureName()}`,
    exe,
  )
}

async function isExecutable(file) {
  try {
    const st = await stat(file)
    if (!st.isFile()) return false
    if (process.platform !== 'win32') await access(file, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Finds an executable without a shell. Windows .cmd/.bat shims are skipped. */
export async function findOnPath(name, env = process.env) {
  const pathValue = env.PATH ?? env.Path ?? ''
  const dirs = pathValue.split(delimiter).map((p) => p.trim().replace(/^"|"$/g, '')).filter(Boolean)
  const exts =
    process.platform === 'win32'
      ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      if (/^\.(?:cmd|bat|com)$/i.test(ext)) continue
      const candidates = new Set([
        join(dir, name + ext.toLowerCase()),
        join(dir, name + ext),
      ])
      for (const candidate of candidates) {
        if (await isExecutable(candidate)) return candidate
      }
    }
  }
  return undefined
}

function cleanErrorText(value) {
  return String(value ?? '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim()
}

/**
 * Runs a command without a shell. Returns stdout/stderr; rejects on a non-zero
 * exit, timeout or abort. Output is capped rather than allowed to exhaust the
 * DSH host process.
 */
export function runCommand(cmd, args, options = {}) {
  const {
    cwd,
    timeoutMs = 120_000,
    env = {},
    signal,
    onLine,
    maxOutputBytes = MAX_OUTPUT_BYTES,
    input,
  } = options

  return new Promise((resolvePromise, rejectPromise) => {
    let child
    try {
      child = spawn(cmd, args, {
        cwd,
        shell: false,
        windowsHide: true,
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...BASE_ENV, ...env },
      })
    } catch (error) {
      rejectPromise(new Error(`${basename(cmd)} could not be started: ${error.message}`))
      return
    }

    const stdoutChunks = []
    const stderrChunks = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let settled = false
    let timedOut = false
    let aborted = false
    let killTimer
    const lineDecoder = new StringDecoder('utf8')
    const errDecoder = new StringDecoder('utf8')
    let lineBuffer = ''
    let errBuffer = ''

    const cleanup = () => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      signal?.removeEventListener?.('abort', onAbort)
    }

    if (input !== undefined && child.stdin) {
      child.stdin.on('error', () => {
        // A fast-exiting process may close stdin before the write drains; the
        // exit status below is the useful error in that case.
      })
      child.stdin.end(input)
    }

    const fail = (error) => {
      if (settled) return
      settled = true
      cleanup()
      rejectPromise(error)
    }

    const stop = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // already gone
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // already gone
        }
      }, 2500)
      killTimer.unref?.()
    }

    const onAbort = () => {
      aborted = true
      stop()
    }

    let timer
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true
        stop()
      }, timeoutMs)
      timer.unref?.()
    }

    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout.on('data', (chunk) => {
      if (settled) return
      stdoutBytes += chunk.length
      if (stdoutBytes > maxOutputBytes) {
        stop()
        fail(new Error(`${basename(cmd)} produced too much output`))
        return
      }
      stdoutChunks.push(chunk)
      if (onLine) {
        const text = lineDecoder.write(chunk)
        const next = lineBuffer + text
        const parts = next.split(/\r?\n/)
        lineBuffer = parts.pop() ?? ''
        for (const line of parts) if (line.trim()) onLine(line.trim())
      }
    })

    child.stderr.on('data', (chunk) => {
      if (settled) return
      stderrBytes += chunk.length
      if (stderrBytes > maxOutputBytes) {
        stop()
        fail(new Error(`${basename(cmd)} produced too much output`))
        return
      }
      stderrChunks.push(chunk)
      if (onLine) {
        const text = errDecoder.write(chunk)
        const next = errBuffer + text
        const parts = next.split(/\r?\n/)
        errBuffer = parts.pop() ?? ''
        for (const line of parts) if (line.trim()) onLine(line.trim())
      }
    })

    child.on('error', (error) => {
      fail(
        Object.assign(
          new Error(`${basename(cmd)} could not be started: ${error.message}`),
          { code: error.code },
        ),
      )
    })

    child.on('close', (code, closeSignal) => {
      if (settled) return
      settled = true
      cleanup()
      if (onLine) {
        for (const line of (lineBuffer + lineDecoder.end()).split(/\r?\n/)) if (line.trim()) onLine(line.trim())
        const errTail = errDecoder.end()
        for (const line of (errBuffer + errTail).split(/\r?\n/)) if (line.trim()) onLine(line.trim())
      }
      const stdout = Buffer.concat(stdoutChunks).toString('utf8')
      const stderr = Buffer.concat(stderrChunks).toString('utf8')
      if (aborted) {
        rejectPromise(Object.assign(new Error(`${basename(cmd)} ${args[0] ?? ''} was cancelled`), { name: 'AbortError', cancelled: true, stdout, stderr }))
        return
      }
      if (timedOut) {
        rejectPromise(
          Object.assign(
            new Error(`${basename(cmd)} ${args[0] ?? ''} timed out after ${Math.round(timeoutMs / 1000)} s`),
            { timeout: true, stdout, stderr },
          ),
        )
        return
      }
      if (code !== 0) {
        const first = cleanErrorText(stderr || stdout)
          .split(/\r?\n/)
          .find((line) => /Error:/.test(line)) ?? cleanErrorText(stderr || stdout).split(/\r?\n/)[0] ?? ''
        rejectPromise(
          Object.assign(
            new Error(`${basename(cmd)} ${args[0] ?? ''} failed${code === null ? '' : ` (exit ${code})`}${first ? `: ${first.replace(/^.*Error:\s*/, '')}` : ''}`),
            { code, signal: closeSignal, stdout, stderr },
          ),
        )
        return
      }
      resolvePromise({ stdout, stderr })
    })
  })
}

export async function binaryVersion(cmd) {
  try {
    const { stdout, stderr } = await runCommand(cmd, ['version'], { timeoutMs: 10_000 })
    const match = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(`${stdout}\n${stderr}`)
    return match?.[1]
  } catch {
    return undefined
  }
}

async function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/** A deliberately small ZIP reader for the single executable in a Terraform release archive. */
export function extractZipFile(bytes, wantedName) {
  const buf = Buffer.from(bytes)
  const min = Math.max(0, buf.length - 22 - 65535)
  let eocd = -1
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('the Terraform download is not a ZIP archive')
  const entries = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < entries && p + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const compressedSize = buf.readUInt32LE(p + 20)
    const size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const offset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    if (name === wantedName) {
      if (size > 256 * 1024 * 1024) throw new Error('the Terraform executable in the archive is unexpectedly large')
      if (offset + 30 > buf.length || buf.readUInt32LE(offset) !== 0x04034b50) throw new Error('the Terraform archive has a bad local header')
      const localNameLen = buf.readUInt16LE(offset + 26)
      const localExtraLen = buf.readUInt16LE(offset + 28)
      const start = offset + 30 + localNameLen + localExtraLen
      if (start + compressedSize > buf.length) throw new Error('the Terraform archive is truncated')
      const compressed = buf.subarray(start, start + compressedSize)
      let out
      if (method === 0) out = Buffer.from(compressed)
      else if (method === 8) out = inflateRawSync(compressed, { maxOutputLength: 256 * 1024 * 1024 })
      else throw new Error(`the Terraform archive uses unsupported compression method ${method}`)
      if (out.length !== size) throw new Error('the Terraform executable did not match its declared size')
      return out
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return undefined
}

async function fetchBytes(url, { timeoutMs = 120_000, label } = {}) {
  let response
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'dsh-terraform-viewer' },
    })
  } catch (error) {
    throw new Error(`${label ?? 'Download'} failed: ${error.message}`)
  }
  if (!response.ok) throw new Error(`${label ?? 'Download'} failed with HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_DOWNLOAD_BYTES) throw new Error(`${label ?? 'Download'} is too large (${declared} bytes)`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > MAX_DOWNLOAD_BYTES) throw new Error(`${label ?? 'Download'} is too large`)
  return buffer
}

const installs = new Map()
const integrityFixed = new Set()

/**
 * DSH keeps its home under a Low mandatory integrity label on Windows. A
 * Terraform executable downloaded there inherits Low integrity, so Terraform
 * is then refused permission to write a plan file in an ordinary workspace.
 * Raising just the version directory to Medium lets the child process write
 * normally while leaving the rest of DSH_HOME untouched.
 */
async function raiseManagedRuntimeIntegrity(directory, log = () => {}) {
  if (process.platform !== 'win32') return
  if (integrityFixed.has(directory)) return
  integrityFixed.add(directory)
  const icacls = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe')
  try {
    await runCommand(icacls, [directory, '/setintegritylevel', '(OI)(CI)M'], { timeoutMs: 15_000 })
  } catch (error) {
    integrityFixed.delete(directory)
    log(`Could not raise the Terraform runtime's Windows integrity label: ${cleanErrorText(error?.stderr || error?.message)}`)
  }
}

/**
 * Downloads a pinned official Terraform release into the plugin's data
 * directory, verifies the published SHA-256 checksum, and extracts just the
 * executable. Concurrent callers share one download.
 */
export async function ensureTerraform(version, { config = {}, log = () => {} } = {}) {
  if (!SAFE_VERSION.test(version)) throw new Error(`invalid Terraform version: ${version}`)
  const destination = managedTerraformPath(version, config)
  if (await isExecutable(destination)) return destination
  const key = `${dataDirectory(config)}|terraform|${version}`
  let pending = installs.get(key)
  if (!pending) {
    pending = (async () => {
      const osName = platformName()
      const archName = architectureName()
      const archive = `terraform_${version}_${osName}_${archName}.zip`
      const base = `https://releases.hashicorp.com/terraform/${version}`
      log(`Downloading Terraform v${version} for ${osName}/${archName}…`)
      const checksums = (await fetchBytes(`${base}/terraform_${version}_SHA256SUMS`, { label: 'Terraform checksum download' })).toString('utf8')
      const wanted = checksums
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/))
        .find((parts) => parts.length >= 2 && parts[1].replace(/^\*/, '') === archive)?.[0]
      if (!wanted || !/^[a-f0-9]{64}$/i.test(wanted)) {
        throw new Error(`Terraform v${version} has no published checksum for ${osName}/${archName}`)
      }
      log(`Checksum found; downloading ${archive}…`)
      const zip = await fetchBytes(`${base}/${archive}`, { label: 'Terraform download', timeoutMs: 180_000 })
      const actual = await sha256Buffer(zip)
      if (actual.toLowerCase() !== wanted.toLowerCase()) {
        throw new Error(`Terraform v${version} checksum mismatch (expected ${wanted}, got ${actual})`)
      }
      log('Checksum verified; extracting the Terraform executable…')
      const exe = extractZipFile(zip, osName === 'windows' ? 'terraform.exe' : 'terraform')
      if (!exe) throw new Error(`Terraform v${version} archive contained no terraform executable`)
      await mkdir(dirname(destination), { recursive: true })
      const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temporary, exe, { mode: 0o755 })
      if (process.platform !== 'win32') await chmod(temporary, 0o755)
      await rename(temporary, destination)
      await raiseManagedRuntimeIntegrity(dirname(destination), log)
      log(`Installed Terraform v${version} in ${dirname(destination)}.`)
      return destination
    })().finally(() => installs.delete(key))
    installs.set(key, pending)
  }
  return pending
}

/**
 * Downloads the matching official OpenTofu release into the plugin's data
 * directory. OpenTofu is version-coupled to the binary plans it writes, so this
 * uses the exact writer version and GitHub's published SHA-256 checksum list.
 */
export async function ensureOpenTofu(version, { config = {}, log = () => {} } = {}) {
  if (!SAFE_VERSION.test(version)) throw new Error(`invalid OpenTofu version: ${version}`)
  const destination = managedTofuPath(version, config)
  if (await isExecutable(destination)) return destination
  const key = `${dataDirectory(config)}|tofu|${version}`
  let pending = installs.get(key)
  if (!pending) {
    pending = (async () => {
      const osName = platformName()
      const archName = architectureName()
      const archive = `tofu_${version}_${osName}_${archName}.zip`
      const base = `https://github.com/opentofu/opentofu/releases/download/v${version}`
      log(`Downloading OpenTofu v${version} for ${osName}/${archName}…`)
      const checksums = (await fetchBytes(`${base}/tofu_${version}_SHA256SUMS`, { label: 'OpenTofu checksum download' })).toString('utf8')
      const wanted = checksums
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/))
        .find((parts) => parts.length >= 2 && parts[1].replace(/^\*/, '') === archive)?.[0]
      if (!wanted || !/^[a-f0-9]{64}$/i.test(wanted)) {
        throw new Error(`OpenTofu v${version} has no published checksum for ${osName}/${archName}`)
      }
      log(`Checksum found; downloading ${archive}…`)
      const zip = await fetchBytes(`${base}/${archive}`, { label: 'OpenTofu download', timeoutMs: 180_000 })
      const actual = await sha256Buffer(zip)
      if (actual.toLowerCase() !== wanted.toLowerCase()) {
        throw new Error(`OpenTofu v${version} checksum mismatch (expected ${wanted}, got ${actual})`)
      }
      log('Checksum verified; extracting the OpenTofu executable…')
      const exe = extractZipFile(zip, osName === 'windows' ? 'tofu.exe' : 'tofu')
      if (!exe) throw new Error(`OpenTofu v${version} archive contained no tofu executable`)
      await mkdir(dirname(destination), { recursive: true })
      const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temporary, exe, { mode: 0o755 })
      if (process.platform !== 'win32') await chmod(temporary, 0o755)
      await rename(temporary, destination)
      await raiseManagedRuntimeIntegrity(dirname(destination), log)
      log(`Installed OpenTofu v${version} in ${dirname(destination)}.`)
      return destination
    })().finally(() => installs.delete(key))
    installs.set(key, pending)
  }
  return pending
}

/**
 * Resolve a Terraform (or, when available, OpenTofu) binary. With `exact`,
 * only the version that wrote a binary plan is accepted; the managed copy is
 * fetched when no matching system binary exists.
 */
export async function resolveTerraform({
  flavor = 'terraform',
  version,
  exact = false,
  config = {},
  log = () => {},
} = {}) {
  const preferredVersion =
    flavor === 'opentofu'
      ? config.tofuVersion || DEFAULT_OPENTOFU_VERSION
      : config.terraformVersion || DEFAULT_TERRAFORM_VERSION
  const wanted = version || preferredVersion
  if (wanted && !SAFE_VERSION.test(wanted)) throw new Error(`invalid Terraform version in config: ${wanted}`)
  const configured = flavor === 'opentofu' ? config.tofuPath : config.terraformPath
  if (typeof configured === 'string' && configured.trim()) {
    const cmd = resolve(configured)
    if (!(await isExecutable(cmd))) throw new Error(`configured ${flavor} binary is not an executable file: ${cmd}`)
    const got = await binaryVersion(cmd)
    if (exact && version && got && got !== version) {
      throw new Error(`configured ${basename(cmd)} reports v${got}, but this plan was written with ${flavor} v${version}`)
    }
    return { cmd, name: basename(cmd), version: got ?? wanted, managed: false }
  }

  const commandName = flavor === 'opentofu' ? 'tofu' : 'terraform'
  const system = await findOnPath(commandName)
  if (system) {
    const got = await binaryVersion(system)
    if (!exact || !version || got === version) {
      return { cmd: system, name: commandName, version: got ?? version, managed: false }
    }
  }

  if (flavor === 'opentofu') {
    const managed = managedTofuPath(wanted, config)
    if (await isExecutable(managed)) {
      await raiseManagedRuntimeIntegrity(dirname(managed), log)
      return { cmd: managed, name: 'tofu', version: wanted, managed: true }
    }
    if (config.autoInstall === false) {
      throw new Error(`OpenTofu v${wanted} is needed but is not installed in the plugin's data folder, and autoInstall is off.`)
    }
    const installed = await ensureOpenTofu(wanted, { config, log })
    await raiseManagedRuntimeIntegrity(dirname(installed), log)
    return { cmd: installed, name: 'tofu', version: wanted, managed: true }
  }

  if (version || exact) {
    const target = version || wanted
    const managed = managedTerraformPath(target, config)
    if (await isExecutable(managed)) {
      await raiseManagedRuntimeIntegrity(dirname(managed), log)
      return { cmd: managed, name: 'terraform', version: target, managed: true }
    }
    if (config.autoInstall === false) {
      throw new Error(`Terraform v${target} is needed but is not installed in the plugin's data folder, and autoInstall is off.`)
    }
    const installed = await ensureTerraform(target, { config, log })
    await raiseManagedRuntimeIntegrity(dirname(installed), log)
    return { cmd: installed, name: 'terraform', version: target, managed: true }
  }

  throw new Error('No Terraform executable is available. Install one on PATH or enable autoInstall.')
}

const FORBIDDEN_ARGS = ['-out', '-chdir', '-state', '-state-out', '-backup', '-generate-config-out', '-json', '-input']
const VALUE_ARGS = ['-var', '-var-file', '-target', '-replace', '-exclude', '-lock-timeout', '-parallelism']

/** Validates configured extra `plan` arguments; refuses positional arguments and output redirection. */
export function validatePlanArgs(args) {
  if (!Array.isArray(args)) return []
  const out = []
  let wantsValue = false
  for (const value of args) {
    if (typeof value !== 'string' || !value.trim()) continue
    const s = value.trim()
    if (/[\r\n\0]/.test(s)) throw new Error('planArgs: an argument holds a control character')
    if (!s.startsWith('-')) {
      if (!wantsValue) throw new Error(`planArgs: "${s}" is not an option (options start with -) and does not follow one that takes a value`)
      wantsValue = false
      out.push(s)
      continue
    }
    const name = s.replace(/^--?/, '-').split('=')[0]
    if (FORBIDDEN_ARGS.includes(name)) throw new Error(`planArgs: ${name} is not allowed`)
    wantsValue = !s.includes('=') && VALUE_ARGS.includes(name)
    out.push(s)
  }
  return out
}

function rememberLine(lines, line) {
  lines.push(line)
  if (lines.length > MAX_LOG_LINES) lines.shift()
}

/** `terraform show -json` for a binary plan, using the version that wrote it. */
export async function showJsonPlan(filePath, info, { config = {}, log = () => {} } = {}) {
  const flavor = info?.flavor === 'opentofu' ? 'opentofu' : 'terraform'
  const exactVersion = typeof info?.version === 'string' && SAFE_VERSION.test(info.version) ? info.version : undefined
  const binary = await resolveTerraform({
    flavor,
    version: exactVersion || config.terraformVersion || DEFAULT_TERRAFORM_VERSION,
    exact: Boolean(exactVersion),
    config,
    log,
  })
  let base = basename(filePath)
  if (base.startsWith('-')) base = `.${sep}${base}`
  const { stdout } = await runCommand(binary.cmd, ['show', '-json', '-no-color', base], {
    cwd: dirname(filePath),
    timeoutMs: Number.isFinite(config.showTimeoutMs) ? config.showTimeoutMs : DEFAULT_SHOW_TIMEOUT_MS,
    onLine: log,
  })
  return { json: stdout, binary }
}

/**
 * Runs init when needed, plan -out in a temporary folder, then show -json.
 * The temporary plan is always removed; apply is never run.
 */
export async function runPlan(dir, { config = {}, varFile, signal, log = () => {}, onStep = () => {} } = {}) {
  const wanted = config.terraformVersion || DEFAULT_TERRAFORM_VERSION
  onStep('tool', `Resolving Terraform v${wanted}…`)
  const binary = await resolveTerraform({ flavor: 'terraform', version: wanted, exact: true, config, log })
  if (!(await stat(dir)).isDirectory()) throw new Error(`not a directory: ${dir}`)

  const initialised = await isDirectory(join(dir, '.terraform'))
  if (!initialised && config.autoInit !== false) {
    onStep('init', 'Initialising this Terraform folder…')
    log('$ terraform init -input=false -no-color')
    await runCommand(binary.cmd, ['init', '-input=false', '-no-color'], {
      cwd: dir,
      timeoutMs: DEFAULT_INIT_TIMEOUT_MS,
      signal,
      onLine: (line) => log(`init: ${line}`),
    })
  }

  const temporary = await mkdtemp(join(tmpdir(), 'dsh-terraform-viewer-'))
  const out = join(temporary, 'plan.tfplan')
  const extra = validatePlanArgs(config.planArgs)
  const args = ['plan', '-input=false', '-no-color']
  if (process.platform === 'win32') args.push('-lock=false')
  args.push(`-out=${out}`)
  if (typeof varFile === 'string' && varFile) args.push(`-var-file=${varFile}`)
  args.push(...extra)

  try {
    onStep('plan', 'Running terraform plan…')
    log(`$ terraform ${args.join(' ')}`)
    const planTimeout = Number.isFinite(config.planTimeoutMs) ? config.planTimeoutMs : DEFAULT_PLAN_TIMEOUT_MS
    try {
      await runCommand(binary.cmd, args, {
        cwd: dir,
        timeoutMs: planTimeout,
        signal,
        onLine: log,
      })
    } catch (error) {
      // Some Windows security policies let Terraform run but deny its attempt
      // to write a plan file. A normal `terraform plan` (text) still works and
      // is enough to show the changes; the parser marks it as a text plan.
      const failure = `${error?.message ?? ''}\n${error?.stderr ?? ''}`
      if (!/Failed to write plan file/i.test(failure)) throw error
      log('Terraform could not write a binary plan file here. Reading its text plan output instead…')
      onStep('plan', 'Running terraform plan without a plan file…')
      const textArgs = args.filter((arg) => !arg.startsWith('-out='))
      const { stdout } = await runCommand(binary.cmd, textArgs, {
        cwd: dir,
        timeoutMs: planTimeout,
        signal,
        onLine: log,
      })
      return { text: stdout, binary, textFallback: true }
    }
    onStep('show', 'Reading the plan JSON…')
    const { stdout } = await runCommand(binary.cmd, ['show', '-json', '-no-color', out], {
      cwd: dir,
      timeoutMs: Number.isFinite(config.showTimeoutMs) ? config.showTimeoutMs : DEFAULT_SHOW_TIMEOUT_MS,
      signal,
    })
    return { json: stdout, binary }
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => {})
  }
}

export async function readRuntimeSummary(config = {}) {
  const wanted = config.terraformVersion || DEFAULT_TERRAFORM_VERSION
  const system = await findOnPath('terraform')
  const systemVersion = system ? await binaryVersion(system) : undefined
  const managed = await isExecutable(managedTerraformPath(wanted, config))
  return {
    pinnedVersion: wanted,
    autoInstall: config.autoInstall !== false,
    autoInit: config.autoInit !== false,
    systemPath: system ?? null,
    systemVersion: systemVersion ?? null,
    managed: managed
      ? { version: wanted, path: managedTerraformPath(wanted, config) }
      : null,
  }
}

/**
 * Format HCL from stdin with Terraform's own formatter. Nothing is written to
 * disk: the preview displays the returned text and leaves the source file as-is.
 */
export async function formatHcl(text, { config = {}, log = () => {} } = {}) {
  if (typeof text !== 'string') throw new Error('formatHcl needs text')
  if (text.length > 8 * 1024 * 1024) throw new Error('the file is too large to format here')
  const version = config.terraformVersion || DEFAULT_TERRAFORM_VERSION
  const binary = await resolveTerraform({ flavor: 'terraform', version, exact: true, config, log })
  const { stdout } = await runCommand(binary.cmd, ['fmt', '-'], {
    cwd: process.cwd(),
    input: text,
    timeoutMs: 30_000,
    maxOutputBytes: 16 * 1024 * 1024,
  })
  return { text: stdout, version: binary.version || version }
}

export { MAX_LOG_LINES }
