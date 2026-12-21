/**
 * The generated facade compiles into the same Swift module and Kotlin package as the fixed runtime, and
 * nitrogen's types compile into the same core module as the fixed Nitro-bound pieces. So every type the fixed native
 * runtime declares at top level, at any access level, is a name a contract or a contract type may not take.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FIXED_GENERATED_NAMES } from '../../src/generator/names'
import { read } from './helpers'

const PKG = join(import.meta.dir, '..', '..')
const FIXED_SOURCES = [
  join(PKG, 'ios', 'Sources', 'NitroContracts'),
  join(PKG, 'ios', 'Core'),
  join(PKG, 'ios', 'Base'),
  join(PKG, 'android', 'src', 'main', 'kotlin'),
  join(PKG, 'android', 'nitro', 'kotlin'),
]

const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []

const DECLARATION =
  /^(?:@\w+ )*(?:(?:public|package|internal|private|fileprivate|final|open|data|sealed|abstract|enum|annotation|indirect|fun) )*(?:class|struct|enum|protocol|actor|typealias|object|interface) ([A-Z]\w*)/gm

function declaredTypeNames(): string[] {
  const names = new Set<string>()
  for (const file of FIXED_SOURCES.flatMap(walk).filter((f) => /\.(swift|kt)$/.test(f))) {
    for (const match of readFileSync(file, 'utf8').matchAll(DECLARATION)) names.add(match[1]!)
  }
  return [...names].sort()
}


describe('names the fixed native runtime declares are reserved', () => {
  test('the scan finds the runtime (sanity)', () => {
    expect(declaredTypeNames()).toEqual(expect.arrayContaining(['ContractSurface', 'ContractRuntime', 'Wire', 'Relay', 'Line', 'RuntimePorts']))
  })

  test('every top-level type of the fixed Swift and Kotlin runtime is a reserved name', () => {
    const missing = declaredTypeNames().filter((name) => !FIXED_GENERATED_NAMES.includes(name))
    expect(missing).toEqual([])
  })

  for (const name of ['ContractSurface', 'ContractRuntime', 'Wire', 'Relay']) {
    test(`a contract named ${name} is refused`, () => {
      const { diagnostics } = read(`export interface ${name} extends Contract { a(): void }\n`)
      expect(diagnostics.map((d) => d.code)).toContain('GENERATED_NAME_CONFLICT')
    })
  }

  test('a struct named like an internal runtime type is refused', () => {
    const { diagnostics } = read('export type StartedSource = { id: string }\nexport interface A extends Contract { a(): StartedSource }\n')
    expect(diagnostics.map((d) => d.code)).toContain('GENERATED_NAME_CONFLICT')
  })
})
