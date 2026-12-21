// Read-only workspace discovery for the Terraform sidebar: .tf files, plan
// candidates, module folders and the small amount of HCL structure needed to
// show an outline and jump from a plan resource to its source block.

import { access, lstat, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { modulePath, parseResourceAddress, splitAddress } from '../lib/plan-core.js'

const IGNORED_DIRS = new Set([
  '.git',
  '.terraform',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.terragrunt-cache',
  '.next',
  '.nuxt',
  '.testtmp',
  'dist',
  'coverage',
])
const MAX_SCAN_FILES = 8000
const MAX_DEPTH = 12
const MAX_TF_BYTES = 4 * 1024 * 1024

export const toPosix = (value) => value.split(sep).join('/')

export function resolveInRoot(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || relativePath.includes('\0')) {
    throw new Error('a workspace-relative path is required')
  }
  const absoluteRoot = resolve(root)
  if (relativePath === '.') return absoluteRoot
  const absolute = resolve(absoluteRoot, relativePath)
  const rel = relative(absoluteRoot, absolute)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('path is outside the workspace')
  return absolute
}

export function relativeInRoot(root, absolutePath) {
  return toPosix(relative(resolve(root), resolve(absolutePath)))
}

/** Whether a filename is a likely Terraform plan. Content detection remains authoritative. */
export function isPlanCandidate(name) {
  const lower = name.toLowerCase()
  if (lower === 'tfplan' || lower.endsWith('.tfplan')) return true
  if (lower === 'plan' || lower.endsWith('.plan')) return true
  if (/\.(json|txt|log)$/.test(lower) && /(^|[._-])plan([._-]|$)/.test(lower)) return true
  return false
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Records only the workspace-relative paths and small metadata. Files are
 * never read here, so opening the tab on a large repository stays cheap.
 */
export async function scanWorkspace(root) {
  const absoluteRoot = resolve(root)
  const files = []
  let truncated = false

  async function walk(dir, depth) {
    if (depth > MAX_DEPTH || files.length >= MAX_SCAN_FILES) {
      truncated = true
      return
    }
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= MAX_SCAN_FILES) {
        truncated = true
        return
      }
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        await walk(join(dir, entry.name), depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const full = join(dir, entry.name)
      const rel = toPosix(relative(absoluteRoot, full))
      const lower = entry.name.toLowerCase()
      let kind
      if (lower.endsWith('.tf')) kind = 'tf'
      else if (lower.endsWith('.tfvars') || lower.endsWith('.tfvars.json')) kind = 'tfvars'
      else if (isPlanCandidate(entry.name)) kind = 'plan'
      else continue
      let size = 0
      let mtime = 0
      try {
        const st = await stat(full)
        size = st.size
        mtime = st.mtimeMs
      } catch {
        continue
      }
      files.push({ path: rel, kind, size, mtime })
    }
  }

  await walk(absoluteRoot, 0)

  const tfFiles = files.filter((f) => f.kind === 'tf')
  const planFiles = files.filter((f) => f.kind === 'plan')
  const tfvarsFiles = files.filter((f) => f.kind === 'tfvars')

  const byDir = new Map()
  for (const file of tfFiles) {
    const dir = posix.dirname(file.path)
    const key = dir === '.' ? '.' : dir
    const current = byDir.get(key) ?? { dir: key, tfFiles: [], tfvarsFiles: [], initialized: false }
    current.tfFiles.push(file.path)
    byDir.set(key, current)
  }
  for (const file of tfvarsFiles) {
    const dir = posix.dirname(file.path)
    const current = byDir.get(dir === '.' ? '.' : dir)
    if (current) current.tfvarsFiles.push(file.path)
  }
  const modules = [...byDir.values()].sort((a, b) => {
    const ad = a.dir === '.' ? 0 : a.dir.split('/').length
    const bd = b.dir === '.' ? 0 : b.dir.split('/').length
    return ad - bd || a.dir.localeCompare(b.dir)
  })
  for (const module of modules) {
    module.name = module.dir === '.' ? basename(absoluteRoot) : basename(module.dir)
    module.initialized = await isDirectory(join(absoluteRoot, module.dir, '.terraform'))
  }

  return {
    root: absoluteRoot,
    name: basename(absoluteRoot),
    modules,
    tfFiles,
    planFiles,
    tfvarsFiles,
    truncated,
  }
}

/** A small block outline made from top-level-looking HCL declaration lines. */
export function outlineHcl(text) {
  const blocks = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    let m
    if ((m = /^[ \t]*(resource|data)\s+"([^"]+)"\s+"([^"]+)"\s*\{/.exec(line))) {
      blocks.push({ kind: m[1], type: m[2], name: m[3], label: `${m[1]} ${m[2]}.${m[3]}`, line: i + 1 })
      continue
    }
    if ((m = /^[ \t]*(module|variable|output|provider|import|moved|removed|check)\s+"([^"]+)"/.exec(line))) {
      blocks.push({ kind: m[1], type: m[1], name: m[2], label: `${m[1]} ${m[2]}`, line: i + 1 })
      continue
    }
    if ((m = /^[ \t]*(terraform|locals)\s*\{/.exec(line))) {
      blocks.push({ kind: m[1], type: m[1], name: m[1], label: m[1], line: i + 1 })
    }
  }
  return blocks
}

/** Reads a .tf file, bounded so a huge generated file cannot freeze the tab. */
export async function readTf(root, relativePath) {
  const absolute = resolveInRoot(root, relativePath)
  if (!/\.tf$/i.test(absolute)) throw new Error('only .tf files can be read here')
  const st = await stat(absolute)
  if (!st.isFile()) throw new Error('not a file')
  if (st.size > MAX_TF_BYTES) throw new Error(`the .tf file is ${Math.round(st.size / 1024 / 1024)} MB; the limit is 4 MB`)
  const text = await readFile(absolute, 'utf8')
  return { path: toPosix(relativePath), text, outline: outlineHcl(text) }
}

/** Write an edited HCL-family source file back to the workspace. Explicit user action only. */
export async function saveTf(root, relativePath, text) {
  if (typeof text !== 'string') throw new Error('the edited text must be a string')
  if (text.length > MAX_TF_BYTES) throw new Error('the edited file is too large to save here')
  const absolute = resolveInRoot(root, relativePath)
  if (!/\.(?:tf|tofu|tfvars)$/i.test(absolute)) {
    throw new Error('only .tf, .tofu and .tfvars files can be edited here')
  }
  const info = await lstat(absolute)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('this path is not a regular file in the workspace')
  const realRoot = await realpath(root)
  const realFile = await realpath(absolute)
  const within = relative(realRoot, realFile)
  if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('path is outside the workspace')

  const original = (await readFile(absolute)).toString('utf8')
  let output = text
  if (original.startsWith('\uFEFF') && !output.startsWith('\uFEFF')) output = '\uFEFF' + output
  if (original.includes('\r\n') && !output.includes('\r\n') && output.includes('\n')) {
    output = output.replace(/\n/g, '\r\n')
  }
  if (Buffer.byteLength(output, 'utf8') > MAX_TF_BYTES) throw new Error('the edited file is too large to save here')
  await writeFile(absolute, output, 'utf8')
  return { path: toPosix(relativePath), bytes: Buffer.byteLength(output, 'utf8'), lines: output.split(/\r?\n/).length }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The local `source` of a module block, or undefined for a registry/git source. */
function localModuleSource(text, moduleName) {
  const lines = text.split(/\r?\n/)
  const re = new RegExp(`^[ \\t]*module\\s+"${escapeRe(moduleName)}"\\s*\\{`)
  for (let i = 0; i < lines.length; i += 1) {
    if (!re.test(lines[i])) continue
    let depth = 0
    let started = false
    const body = []
    for (let j = i; j < lines.length; j += 1) {
      const line = lines[j]
      let inString = false
      let escaped = false
      for (const ch of line) {
        if (escaped) {
          escaped = false
          continue
        }
        if (ch === '\\' && inString) {
          escaped = true
          continue
        }
        if (ch === '"') {
          inString = !inString
          continue
        }
        if (inString) continue
        if (ch === '{') {
          depth += 1
          started = true
        } else if (ch === '}') depth -= 1
      }
      body.push(line)
      if (started && depth === 0) break
    }
    const source = /^[ \t]*source\s*=\s*"([^"]+)"/m.exec(body.join('\n'))
    if (!source) return undefined
    return source[1].startsWith('./') || source[1].startsWith('../') ? source[1] : undefined
  }
  return undefined
}

/**
 * Finds all HCL blocks that could own a plan resource address. Local module
 * sources are followed one segment at a time; root files sort first when there
 * is no module path.
 */
export async function findBlocks(root, address) {
  const scanned = await scanWorkspace(root)
  const texts = []
  for (const file of scanned.tfFiles) {
    const absolute = resolveInRoot(root, file.path)
    try {
      const st = await stat(absolute)
      if (st.size > MAX_TF_BYTES) continue
      texts.push({ path: file.path, text: await readFile(absolute, 'utf8') })
    } catch {
      // unreadable files simply do not participate in a jump
    }
  }
  if (!texts.length) return []
  const { module, resource } = splitAddress(address)
  const modules = modulePath(module).map((m) => m.replace(/\[.*$/, ''))
  const parsed = parseResourceAddress(resource)
  let moduleDir
  if (modules.length) {
    let candidates = texts
    for (const name of modules) {
      let next
      for (const file of candidates) {
        const src = localModuleSource(file.text, name)
        if (src) {
          next = posix.normalize(posix.join(posix.dirname(file.path), src))
          break
        }
      }
      if (!next) break
      moduleDir = next
      candidates = texts.filter((f) => {
        const dir = posix.dirname(f.path)
        return (dir === '.' && next === '.') || dir === next
      })
    }
  }

  const out = []
  const roots = new Set(['.'])

  if (!parsed.name) {
    const last = modules[modules.length - 1]
    if (!last) return []
    const re = new RegExp(`^[ \\t]*module\\s+"${escapeRe(last)}"\\s*\\{`)
    for (const file of texts) {
      file.text.split(/\r?\n/).forEach((line, i) => {
        if (re.test(line)) {
          out.push({ path: file.path, line: i + 1, label: `module "${last}"`, inModule: false })
        }
      })
    }
    return out
  }

  const kind = parsed.mode === 'data' ? 'data' : 'resource'
  const re = new RegExp(
    `^[ \\t]*${kind}\\s+"${escapeRe(parsed.type)}"\\s+"${escapeRe(parsed.name)}"\\s*\\{`,
  )
  for (const file of texts) {
    const dir = posix.dirname(file.path)
    const inModule = moduleDir !== undefined && dir === moduleDir
    file.text.split(/\r?\n/).forEach((line, i) => {
      if (re.test(line)) {
        out.push({
          path: file.path,
          line: i + 1,
          label: `${kind} "${parsed.type}" "${parsed.name}"`,
          inModule,
        })
      }
    })
  }
  out.sort((a, b) => {
    const am = a.inModule ? 0 : 1
    const bm = b.inModule ? 0 : 1
    const ar = modules.length === 0 && roots.has(posix.dirname(a.path)) ? 0 : 1
    const br = modules.length === 0 && roots.has(posix.dirname(b.path)) ? 0 : 1
    return am - bm || ar - br || a.path.localeCompare(b.path) || a.line - b.line
  })
  return out
}
