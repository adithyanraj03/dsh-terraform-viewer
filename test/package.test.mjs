import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (name) => readFile(join(root, name), 'utf8')

test('manifest is a DSH host+client bundle with the right identifiers', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.name, 'dsh-terraform-viewer')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.equal(pkg.main, './src/index.js')
  assert.equal(pkg.engines.node, '>=22')
  assert.ok(pkg.files.includes('lib'))
  assert.equal(pkg.scripts.postinstall, undefined)

  const patch = await read('cordis.patch.yml')
  assert.match(patch, new RegExp(`name: '${pkg.name}'`))
  assert.match(patch, /id: dsh-terraform-viewer/)
  assert.equal(JSON.parse(await read('dsh.plugin.json')).version, pkg.version)

  const client = await read('lib/client.js')
  assert.match(client, /window\.__ModuleLoader__\.load\(\{\s*id: "dsh-terraform-viewer"/)
  assert.match(client, /documentPreviews/)
  assert.match(client, /sidebar\.right\.tab\.document/)
  assert.match(client, /dsh-terraform-viewer\/hcl/)
  assert.match(client, /dsh-terraform-viewer\/plan/)
  assert.match(client, /remote\.terraformViewer/)
  assert.match(client, /sidebar\.right\.pane\.tab\.title/)
  assert.match(client, /tfv-tab-title/)
  assert.equal(client.includes('Run plan'), false)
})

test('icon and bundled core files are present and within design limits', async () => {
  const icon = await readFile(join(root, 'assets', 'icon.png'))
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.ok(icon.length < 256 * 1024)
  assert.ok((await stat(join(root, 'lib', 'plan-core.js'))).size > 1000)
  assert.ok((await stat(join(root, 'lib', 'tfplan.js'))).size > 1000)
  assert.match(await read('THIRD_PARTY_NOTICES.md'), /Terraform Plan Viewer/)
  assert.ok((await stat(join(root, 'vendor', 'terraform-plan-viewer', 'LICENSE'))).size > 200)
})
