/**
 * The app sees the runtime's public types next to the generated ones, so every one of them is a name a contract or a
 * contract type may not take. Internal types live in another module and are free.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FIXED_GENERATED_NAMES } from '../../src/generator/names'
import { read } from './helpers'

const PKG = join(import.meta.dir, '..', '..')
const FIXED_SOURCES = [join(PKG, 'ios', 'Sources', 'NitroContracts'), join(PKG, 'android', 'src')]

const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []

const SWIFT = /^(?:@[\w()]+ )*public (?:final )?(?:class|struct|enum|protocol|actor|typealias) ([A-Z]\w*)/gm
const KOTLIN = /^(?!internal |private )(?:(?:data|sealed|abstract|open|enum|annotation|fun) )*(?:class|object|interface|typealias) ([A-Z]\w*)/gm

function declaredTypeNames(): string[] {
  const names = new Set<string>()
  for (const file of FIXED_SOURCES.flatMap(walk).filter((f) => /\.(swift|kt)$/.test(f) && !/\/(test|react-native)\//.test(f))) {
    for (const match of readFileSync(file, 'utf8').matchAll(file.endsWith('.kt') ? KOTLIN : SWIFT)) names.add(match[1]!)
  }
  return [...names].sort()
}


describe('names the fixed native runtime declares are reserved', () => {
  test('the scan finds the runtime (sanity)', () => {
    expect(declaredTypeNames()).toEqual(expect.arrayContaining(['ContractIntegration', 'Contracts', 'JSRuntime', 'ProvidedValue']))
  })

  test('every public type of the runtime is a reserved name', () => {
    const missing = declaredTypeNames().filter((name) => !FIXED_GENERATED_NAMES.includes(name))
    expect(missing).toEqual([])
  })

  for (const name of ['ContractIntegration', 'Contracts', 'JSRuntime', 'Provision']) {
    test(`a contract named ${name} is refused`, () => {
      const { diagnostics } = read(`export interface ${name} extends Contract { a(): void }\n`)
      expect(diagnostics.map((d) => d.code)).toContain('GENERATED_NAME_CONFLICT')
    })
  }

  test('a struct named like an internal type of the runtime is accepted', () => {
    const { diagnostics } = read('export type Relay = { id: string }\nexport interface A extends Contract { a(): Relay }\n')
    expect(diagnostics).toEqual([])
  })
})
