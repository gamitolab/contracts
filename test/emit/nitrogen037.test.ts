/**
 * The same questions `nitrogen.test.ts` asks, for Nitro 0.37: its generator accepts the emitted specs, and the emitted
 * adapters implement what it generates. Needs `nitrogen-0.37` and `nitro-core-0.37`, devDependencies of this package.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { emitModule } from '../../src/generator/emit'
import { nitro037 } from '../../src/generator/emit/nitro037'
import { moduleNames, SPEC } from '../../src/generator/emit/names'
import { kotlinWire, swiftWire, typeIndex } from '../../src/generator/emit/types'
import { shapeStructs } from '../../src/generator/emit/wire'
import type { StructType } from '../../src/generator/model'
import { readContracts } from '../../src/generator/reader'
import { ONLY_NITRO_1, PKG, SETS, type SetName } from './helpers'
import { kotlinCases, kotlinSignature, swiftCases, swiftSignature, uncomment, unionCases, walk } from './signatures'

const NITROGEN = join(PKG, 'node_modules', 'nitrogen-0.37', 'lib', 'index.js')
const NITRO_CORE = join(PKG, 'node_modules', 'nitro-core-0.37')
const TSC = join(PKG, 'node_modules', '.bin', 'tsc')
const DIST_TYPES = join(PKG, 'dist', 'index.d.ts')
const names = moduleNames()
const scratches: string[] = []
afterAll(() => {
  for (const s of scratches) if (process.env.KEEP_SCRATCH !== '1') rmSync(s, { recursive: true, force: true })
})

function prepare(set: SetName) {
  const scratch = mkdtempSync(join(tmpdir(), `contracts-037-${set}-`))
  scratches.push(scratch)
  if (process.env.KEEP_SCRATCH === '1') console.log(`scratch kept: ${scratch}`)
  mkdirSync(join(scratch, 'contracts'))
  const sources = SETS[set].map((s) => join(scratch, 'contracts', basename(s)))
  SETS[set].forEach((s, i) => copyFileSync(s, sources[i]!))
  const { model, diagnostics } = readContracts(sources)
  expect(diagnostics).toEqual([])
  const module = join(scratch, 'module')
  const files = emitModule(model, { js: join(module, 'js'), specs: join(module, 'specs'), swift: join(module, 'swift'), kotlin: join(module, 'kotlin') }, names, undefined, '0.37')
  for (const f of files) {
    mkdirSync(dirname(f.path), { recursive: true })
    writeFileSync(f.path, f.contents)
  }
  writeFileSync(join(module, 'nitro.json'), JSON.stringify(nitro037.config(names, 'react-native')))
  writeFileSync(join(module, 'package.json'), JSON.stringify({ name: 'contract-module', private: true }))
  mkdirSync(join(module, 'node_modules'))
  symlinkSync(NITRO_CORE, join(module, 'node_modules', 'nitro-core'))
  const result = spawnSync(process.execPath, [NITROGEN, '.', '--out', 'nitrogen/generated'], { cwd: module, encoding: 'utf8' })
  const types = typeIndex(model.types, '0.37')
  return { scratch, module, files, contracts: model.contracts, types, shapes: nitro037.shapes(model.contracts, types), status: result.status, output: `${result.stdout}\n${result.stderr}` }
}

for (const set of (Object.keys(SETS) as SetName[]).filter((s) => !ONLY_NITRO_1.has(s))) {
  describe(`nitrogen 0.37 on the ${set} specs`, () => {
    const run = prepare(set)
    const swift = (name: string) => readFileSync(join(run.module, 'nitrogen/generated/ios/swift', `${name}.swift`), 'utf8')
    const kotlin = (name: string) => readFileSync(join(run.module, 'nitrogen/generated/android/kotlin', ...names.kotlinCore.split('.'), `${name}.kt`), 'utf8')
    const adapters = (role: string) => run.files.filter((f) => f.role === role).map((f) => f.contents).join('\n')
    const hybrids = [...run.contracts.map((c) => c.name), SPEC.registrationClass, nitro037.registryClass(names)]

    test('it exits 0 and generates every class', () => {
      if (run.status !== 0) console.log(run.output)
      expect(run.status).toBe(0)
      expect(run.output).toContain(`Generated ${hybrids.length}/${hybrids.length} HybridObjects`)
    })

    test('the Swift adapters have every method of its protocols, with the same signature', () => {
      const emitted = new Set(adapters('swift-core').split('\n').map((line) => swiftSignature(line.replace(/ \{.*\}$/, ' {'))))
      for (const name of hybrids) {
        const text = swift(`Hybrid${name}Spec`)
        const body = text.slice(text.indexOf('public protocol'), text.indexOf('public extension'))
        const missing = body.split('\n').map(uncomment).filter((l) => l.startsWith('func ')).map(swiftSignature).filter((s) => !emitted.has(s))
        expect({ name, missing }).toEqual({ name, missing: [] })
      }
    })

    test('a call to JavaScript, which reports its failure in the answer, is not marked with `try`: the app would see a warning', () => {
      expect(adapters('swift-core')).toContain('= provider.')
      expect(adapters('swift-core')).not.toContain('= try provider.')
    })

    test('the Kotlin adapters override every abstract method of its classes, with the same signature', () => {
      const emitted = new Set(adapters('kotlin-core').split('\n').map(kotlinSignature))
      for (const name of hybrids) {
        const missing = kotlin(`Hybrid${name}Spec`).split('\n').map(uncomment).filter((l) => l.startsWith('abstract fun ')).map(kotlinSignature).filter((s) => !emitted.has(s))
        expect({ name, missing }).toEqual({ name, missing: [] })
      }
    })

    test('every struct has the fields the adapters convert', () => {
      const structs = [...run.types.values(), ...[...run.shapes.values()].flatMap(shapeStructs)].filter((t): t is StructType => t.kind === 'struct')
      for (const t of structs) {
        const parameters = swift(t.name).match(/ {2}init\((.*)\) \{/)?.[1]
        expect({ name: t.name, parameters }).toEqual({ name: t.name, parameters: t.fields.map((f) => `${f.name}: ${swiftWire(f.type, run.types)}`).join(', ') })
        const text = kotlin(t.name)
        const fields = text.slice(text.indexOf(`data class ${t.name}(`), text.indexOf(') {')).split('\n').map((l) => l.trim().replace(/,$/, '')).filter((l) => l.startsWith('val '))
        expect({ name: t.name, fields }).toEqual({ name: t.name, fields: t.fields.map((f) => `val ${f.name}: ${kotlinWire(f.type, run.types, true)}`) })
      }
    })

    test('an optional union has a name of its own, and each case of a union converts to the one nitrogen gives that type', () => {
      const named = new Set((adapters('swift-core') + adapters('kotlin-core')).match(/\bVariant_\w+/g))
      const files = walk(join(run.module, 'nitrogen'))
      expect([...named].filter((name) => !files.includes(`${name}.swift`) || !files.includes(`${name}.kt`))).toEqual([])
      expect(files.filter((name) => /^Variant_\w+\.(swift|kt)$/.test(name) && !named.has(name.replace(/\.\w+$/, '')))).toEqual([])
      for (const [union, cases] of unionCases(run.types)) {
        for (const name of [union, SPEC.optionalUnion(union)].filter((name) => files.includes(`${name}.swift`))) {
          expect({ name, cases: swiftCases(swift(name)) }).toEqual({ name, cases: cases.swift })
          expect({ name, cases: kotlinCases(kotlin(name)) }).toEqual({ name, cases: cases.kotlin })
        }
      }
    })

    test('two unions of the same types are one for nitrogen', () => {
      const cases = Object.fromEntries(unionCases(run.types).map(([name, { kotlin }]) => [name, kotlin.join()]))
      expect(Object.values(cases)).toEqual([...new Set(Object.values(cases))])
    })

    test('the Kotlin adapters take nothing of an enum but its entries, with the names nitrogen gives them', () => {
      for (const t of [...run.types.values()].filter((t) => t.kind === 'stringEnum')) {
        const entries = [...kotlin(t.name).matchAll(/^ {2}(\w+)\(\d+\)[,;]/gm)].map((m) => m[1]!)
        const used = [...adapters('kotlin-core').matchAll(new RegExp(`(?<![\\w.])${t.name}\\.(\\w+)`, 'g'))].map((m) => m[1]!)
        expect({ name: t.name, used: [...new Set(used)].sort() }).toEqual({ name: t.name, used: entries.sort() })
      }
      // Only the enums of Nitro 1.0 have these two.
      expect(adapters('kotlin-core')).not.toMatch(/\.stringValue|\.fromString\(/)
    })

    test('no generated file name is longer than a file system takes', () => {
      expect(Math.max(...walk(join(run.module, 'nitrogen')).map((name) => Buffer.byteLength(name)))).toBeLessThanOrEqual(230)
    })

    test('the TypeScript half type-checks against the specs and the published types', () => {
      expect(existsSync(DIST_TYPES)).toBe(true)
      writeFileSync(
        join(run.module, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true, verbatimModuleSyntax: true, types: [], paths: { '@gamitolab/contracts': [DIST_TYPES] } },
          include: ['js/*.ts'],
        }),
      )
      const result = spawnSync(TSC, ['-p', join(run.module, 'tsconfig.json')], { cwd: run.module, encoding: 'utf8' })
      expect(`${result.stdout}${result.stderr}`).toBe('')
    })
  })
}
