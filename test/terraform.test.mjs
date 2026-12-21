import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import {
  DEFAULT_TERRAFORM_VERSION,
  dataDirectory,
  extractZipFile,
  formatHcl,
  managedTerraformPath,
  managedTofuPath,
  resolveTerraform,
  runCommand,
  validatePlanArgs,
} from '../src/terraform.js'

test('plan argument validation refuses output redirection and positional input', () => {
  assert.deepEqual(validatePlanArgs(['-var-file', 'prod.tfvars', '-target=aws_instance.web']), ['-var-file', 'prod.tfvars', '-target=aws_instance.web'])
  assert.throws(() => validatePlanArgs(['-out=x.tfplan']), /-out is not allowed/)
  assert.throws(() => validatePlanArgs(['-chdir=x']), /-chdir is not allowed/)
  assert.throws(() => validatePlanArgs(['stray']), /not an option/)
  assert.deepEqual(validatePlanArgs([null, '', '   ']), [])
})

test('runCommand captures output, rejects non-zero exit, and supports abort', async () => {
  const ok = await runCommand(process.execPath, ['-e', 'process.stdout.write("hello")'], { timeoutMs: 10_000 })
  assert.equal(ok.stdout, 'hello')
  await assert.rejects(
    () => runCommand(process.execPath, ['-e', 'console.error("bad"); process.exit(3)'], { timeoutMs: 10_000 }),
    (error) => error.code === 3 && /exit 3/.test(error.message),
  )
  const controller = new AbortController()
  const pending = runCommand(process.execPath, ['-e', 'setTimeout(()=>{}, 30000)'], { timeoutMs: 30_000, signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, (error) => error.name === 'AbortError')
})

test('managed Terraform paths stay inside the plugin data directory', () => {
  assert.match(managedTerraformPath('1.17.3', { dataDir: 'C:/tmp/tfv' }), /[\\/]terraform[\\/]1\.17\.3[\\/]/)
  assert.equal(dataDirectory({ dataDir: 'C:/tmp/custom' }), 'C:\\tmp\\custom')
})

/** Minimal single-entry ZIP builder for exercising the extractor only. */
function zipWith(name, body, deflate = true) {
  const data = Buffer.from(body)
  const compressed = deflate ? deflateRawSync(data) : data
  const method = deflate ? 8 : 0
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(method, 8)
  local.writeUInt32LE(compressed.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(method, 10)
  central.writeUInt32LE(compressed.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt32LE(0, 42)
  const centralOffset = 30 + name.length + compressed.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + name.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  return Buffer.concat([local, Buffer.from(name), compressed, central, Buffer.from(name), eocd])
}

test('extractZipFile extracts either a stored or a deflated executable', () => {
  for (const deflate of [false, true]) {
    const archive = zipWith('terraform.exe', 'fake-terraform-binary', deflate)
    assert.equal(extractZipFile(archive, 'terraform.exe').toString(), 'fake-terraform-binary')
    assert.equal(extractZipFile(archive, 'not-present.exe'), undefined)
  }
  assert.throws(() => extractZipFile(Buffer.from('not a zip'), 'terraform.exe'), /not a ZIP/)
})

const managedInstalled = existsSync(managedTerraformPath(DEFAULT_TERRAFORM_VERSION))

test('formatHcl uses the managed Terraform formatter without touching a file', { skip: !managedInstalled }, async () => {
  const source = 'resource "terraform_data" "x" { input="hello" }\n'
  const result = await formatHcl(source)
  assert.match(result.text, /input\s+=\s+"hello"/)
  assert.equal(result.version, DEFAULT_TERRAFORM_VERSION)
})

const managedTofuInstalled = existsSync(managedTofuPath('1.13.1'))

test('resolveTerraform uses the managed exact OpenTofu writer version', { skip: !managedTofuInstalled }, async () => {
  const result = await resolveTerraform({ flavor: 'opentofu', version: '1.13.1', exact: true })
  assert.equal(result.name, 'tofu')
  assert.equal(result.version, '1.13.1')
  assert.match(result.cmd, /[\\/]tofu[\\/]1\.13\.1[\\/]/)
})
