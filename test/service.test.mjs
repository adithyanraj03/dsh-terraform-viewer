import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createService } from '../src/service.js'
import { scanWorkspace, outlineHcl, findBlocks, resolveInRoot } from '../src/workspace.js'
import { inspectBinaryPlan } from '../lib/tfplan.js'
import { readFile } from 'node:fs/promises'

const fixtures = fileURLToPath(new URL('./fixtures', import.meta.url))

async function workspaceWithFixtures() {
  const root = await mkdtemp(join(tmpdir(), 'tfv-test-'))
  await cp(fixtures, root, { recursive: true })
  return root
}

function serviceFor(root, config = {}) {
  return createService({
    getSessions: () => ({ get: () => ({ header: { cwd: root } }) }),
    config,
  })
}

test('workspace scan lists .tf, tfvars and plan candidates', async () => {
  const root = await workspaceWithFixtures()
  try {
    await writeFile(join(root, 'dev.tfvars'), 'name = "dev"\n')
    await writeFile(join(root, 'state.json'), '{"hello":"world"}\n')
    const snap = await scanWorkspace(root)
    assert.deepEqual(snap.tfFiles.map((f) => f.path), ['main.tf'])
    assert.deepEqual(snap.planFiles.map((f) => f.path).sort(), ['plan.json', 'plan.log', 'plan.tfplan'])
    assert.equal(snap.tfvarsFiles[0].path, 'dev.tfvars')
    assert.equal(snap.modules[0].dir, '.')
    assert.equal(snap.modules[0].tfFiles.length, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('outlineHcl names top-level Terraform blocks and keeps line numbers', () => {
  const blocks = outlineHcl('variable "env" {\n}\nresource "aws_instance" "web" {\n}\ndata "aws_ami" "base" {\n}\nlocals {\n}\n')
  assert.deepEqual(
    blocks.map((b) => [b.kind, b.label, b.line]),
    [
      ['variable', 'variable env', 1],
      ['resource', 'resource aws_instance.web', 3],
      ['data', 'data aws_ami.base', 5],
      ['locals', 'locals', 7],
    ],
  )
})

test('readPlan JSON: summary, rows, masked sensitive detail, reveal and Markdown', async () => {
  const root = await workspaceWithFixtures()
  const service = serviceFor(root)
  try {
    const info = await service.readPlan('s1', 'plan.json')
    assert.equal(info.label, 'plan.json')
    assert.equal(info.kind, 'json')
    assert.equal(info.rows.length, 26)
    assert.match(info.summary, /3 to add/)
    assert.equal(info.counts.replace, 3)
    assert.equal(info.outputs.find((output) => output.name === 'password').sensitive, true)

    const index = info.rows.findIndex((row) => row.address === 'local_file.config')
    assert.ok(index >= 0)
    const masked = service.detail(info.id, index, false, [])
    const secret = masked.attrs.find((attr) => attr.path === 'sensitive_content')
    assert.equal(secret.before, undefined)
    assert.equal(secret.beforeSensitive, true)
    assert.equal(secret.maskedBefore, true)

    const revealed = service.detail(info.id, index, false, ['sensitive_content'])
    const revealedSecret = revealed.attrs.find((attr) => attr.path === 'sensitive_content')
    assert.ok('before' in revealedSecret)

    assert.equal(service.outputs(info.id, []).find((o) => o.name === 'password').maskedAfter, true)
    assert.ok(service.outputs(info.id, ['password']).find((o) => o.name === 'password').after !== undefined)

    const markdown = service.copyMarkdown(info.id)
    assert.match(markdown, /### Terraform plan: plan\.json/)
    const revealedPassword = service.outputs(info.id, ['password']).find((output) => output.name === 'password').after
    assert.equal(typeof revealedPassword, 'string')
    assert.equal(markdown.includes(revealedPassword), false)
    assert.match(service.copySummary(info.id), /^plan\.json: 3 to add/)

    const code = service.planCode(info.id)
    assert.equal(code.kind, 'json')
    assert.match(code.text, /"output_changes"/)
    assert.equal(code.text.includes('DteSvyszjpqqFoBJ'), false)
    assert.equal(typeof service.formatHcl, 'function')
  } finally {
    service.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('readPlan text log and compare two loaded plans', async () => {
  const root = await workspaceWithFixtures()
  const service = serviceFor(root)
  try {
    const json = await service.readPlan('s1', 'plan.json')
    const text = await service.readPlan('s1', 'plan.log')
    assert.equal(text.kind, 'text')
    assert.equal(text.rows.length, 19)
    assert.ok(text.counts.delete >= 1)
    assert.equal(service.planCode(text.id).kind, 'text')
    assert.match(service.planCode(text.id).text, /Plan:.*1 to import, 6 to add/)

    const comparison = await service.compare(json.id, json.id)
    assert.equal(comparison.a, 'plan.json')
    assert.ok(Array.isArray(comparison.rows))
    assert.equal(typeof comparison.counts.same, 'number')
  } finally {
    service.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('readTf and blockMatches work, and paths cannot escape the workspace', async () => {
  const root = await workspaceWithFixtures()
  const service = serviceFor(root)
  try {
    const tf = await service.readTf('s1', 'main.tf')
    assert.match(tf.text, /resource "random_pet" "server"/)
    assert.equal(tf.outline[0].kind, 'variable')
    const matches = await service.blockMatches('s1', 'local_file.notes["a"]')
    assert.ok(matches.length >= 1)
    assert.equal(matches[0].path, 'main.tf')
    assert.match((await service.readTf('s1', 'main.tf')).text.split(/\r?\n/)[matches[0].line - 1], /local_file.*notes/)
    assert.throws(() => resolveInRoot(root, '../outside'), /outside the workspace/)
    await assert.rejects(() => service.readTf('s1', '../outside.tf'), /outside the workspace/)
  } finally {
    service.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('saveTf edits HCL-family files in the workspace and refuses other targets', async () => {
  const root = await workspaceWithFixtures()
  const service = serviceFor(root)
  try {
    const next = 'variable "env" {\n  type = string\n}\n'
    const beforeSave = (await service.readTf('s1', 'main.tf')).text
    const saved = await service.saveTf('s1', 'main.tf', next)
    assert.equal(saved.path, 'main.tf')
    const afterSave = (await service.readTf('s1', 'main.tf')).text
    assert.equal(afterSave.replaceAll('\r\n', '\n'), next)
    if (beforeSave.includes('\r\n')) assert.ok(afterSave.includes('\r\n'))
    await assert.rejects(() => service.saveTf('s1', 'plan.json', '{}'), /only \.tf, \.tofu and \.tfvars/)
    await assert.rejects(() => service.saveTf('s1', '../escape.tf', 'x'), /outside the workspace/)
  } finally {
    service.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('findBlocks follows a local module source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tfv-module-'))
  try {
    await writeFile(join(root, 'main.tf'), 'module "child" {\n  source = "./modules/child"\n}\n')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'modules', 'child'), { recursive: true })
    await writeFile(join(root, 'modules', 'child', 'main.tf'), 'resource "terraform_data" "inside" {\n}\n')
    const matches = await findBlocks(root, 'module.child.terraform_data.inside')
    assert.equal(matches.length, 1)
    assert.equal(matches[0].path, 'modules/child/main.tf')
    assert.equal(matches[0].inModule, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('binary-plan inspector reads the writer from the zip without running it', async () => {
  const info = inspectBinaryPlan(await readFile(join(fixtures, 'plan.tfplan')))
  assert.equal(info.flavor, 'opentofu')
  assert.equal(info.version, '1.13.1')
  assert.ok(info.entries.includes('tfplan'))
})
