/** What `contracts generate` does with nitrogen, run here with a small one that writes a binding per spec. */
import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nitrogen } from '../../src/cli/nitrogen'

const scratches: string[] = []
afterAll(() => {
  for (const s of scratches) rmSync(s, { recursive: true, force: true })
})

const NITROGEN = `
const { mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs')
const out = process.argv[process.argv.indexOf('--out') + 1]
JSON.parse(readFileSync('nitro.json', 'utf8'))
if (JSON.parse(readFileSync('package.json', 'utf8')).name !== 'app-contracts') throw new Error('not in the package')
require.resolve('react-native-nitro-modules/package.json', { paths: [process.cwd() + '/specs'] })
mkdirSync(out + '/shared', { recursive: true })
for (const spec of readdirSync('specs')) {
  const source = readFileSync('specs/' + spec, 'utf8')
  if (source.includes('broken')) throw new Error(spec + ' is broken')
  writeFileSync(out + '/shared/' + spec.replace('.nitro.ts', '.hpp'), '// ' + source)
}
`

/** A generated module with two specs, in an app that has nitrogen. */
function module_() {
  const app = mkdtempSync(join(tmpdir(), 'contracts-nitrogen-'))
  scratches.push(app)
  const write = (path: string, contents: string) => {
    mkdirSync(join(app, path, '..'), { recursive: true })
    writeFileSync(join(app, path), contents)
  }
  write('node_modules/nitrogen/package.json', JSON.stringify({ name: 'nitrogen', version: '1.0.0-test', bin: 'bin.js' }))
  write('node_modules/nitrogen/bin.js', NITROGEN)
  write('node_modules/react-native-nitro-modules/package.json', JSON.stringify({ name: 'react-native-nitro-modules', version: '1.0.0-test' }))
  write('contracts/package.json', JSON.stringify({ name: 'app-contracts' }))
  write('contracts/nitro.json', JSON.stringify({ environment: 'react-native' }))
  write('contracts/specs/Shop.nitro.ts', 'shop 1')
  write('contracts/specs/Orders.nitro.ts', 'orders 1')
  const root = join(app, 'contracts')
  const bindings = join(root, 'nitrogen', 'generated', 'shared')
  return { root, write, bindings, binding: (name: string) => join(bindings, `${name}.hpp`) }
}

test('a bundler and a native build see only the bindings that changed', () => {
  const { root, write, binding } = module_()
  expect(nitrogen(root)).toEqual({ ok: true, version: '1.0.0-test' })
  const before = statSync(binding('Orders'))
  write('contracts/specs/Shop.nitro.ts', 'shop 2')
  expect(nitrogen(root).ok).toBe(true)
  expect(readFileSync(binding('Shop'), 'utf8')).toBe('// shop 2')
  const after = statSync(binding('Orders'))
  expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs])
  expect(readdirSync(root).sort()).toEqual(['nitro.json', 'nitrogen', 'package.json', 'specs'])
})

test('the bindings of a contract that is gone go too, also when only the case of its name changed', () => {
  const { root, bindings } = module_()
  nitrogen(root)
  renameSync(join(root, 'specs', 'Orders.nitro.ts'), join(root, 'specs', 'ORDERS.nitro.ts'))
  expect(nitrogen(root).ok).toBe(true)
  expect(readdirSync(bindings).sort()).toEqual(['ORDERS.hpp', 'Shop.hpp'])
  rmSync(join(root, 'specs', 'ORDERS.nitro.ts'))
  expect(nitrogen(root).ok).toBe(true)
  expect(readdirSync(bindings)).toEqual(['Shop.hpp'])
})

test('when nitrogen fails, it says why and the bindings of before stay', () => {
  const { root, write, binding } = module_()
  nitrogen(root)
  write('contracts/specs/Orders.nitro.ts', 'broken')
  const result = nitrogen(root)
  expect(result.ok ? '' : result.message).toContain('Orders.nitro.ts is broken')
  expect(existsSync(binding('Shop'))).toBe(true)
  expect(readFileSync(binding('Orders'), 'utf8')).toBe('// orders 1')
})
