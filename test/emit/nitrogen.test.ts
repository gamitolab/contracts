/**
 * Nitrogen accepts the emitted specs, and the emitted adapters match what it generates.
 *
 * For each golden set, in a `mktemp -d` scratch folder outside the repository: copy the contract files, emit into a
 * scratch Nitro module (`nitro.json` from `nitroConfig()`, `#nitro/*` imports, `node_modules/nitro-core` linked to
 * the installed `nitro-core`), run the installed nitrogen (the one Nitro UI's CLI depends on) on it, then compare:
 * - every hybrid class exists in nitrogen's Swift and Kotlin output, and the spec files are left unchanged;
 * - every method signature of nitrogen's Swift protocols and Kotlin abstract classes appears in the emitted adapters;
 * - every field of nitrogen's React provider structs has the type the emitters assume when they convert values;
 * - the TypeScript half type-checks against the specs and the built package (`dist/`, as an app resolves it).
 * Needs nitrogen and nitro-core installed for this package (`test/support/upstream.ts`; the whole file fails when
 * they are not) and, for the last check, `bun scripts/build.ts`.
 * Nothing in the repository is written.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { readContracts } from '../../src/generator/reader'
import { emitModule, type EmittedFile } from '../../src/generator/emit'
import { moduleNames, SPEC, nitroConfig } from '../../src/generator/emit/names'
import { fieldPosition, kotlinWire, swiftWire, typeIndex, type Types } from '../../src/generator/emit/types'
import { FILE_NAME_MAX, byteLength, isExactFamily, predictFileNames } from '../../src/generator/emit/filenames'
import { moduleShapes, withShapeStructs, type ProvidedShape, type Shapes } from '../../src/generator/emit/wire'
import type { ContractModel, Member } from '../../src/generator/model'
import { NITROGEN, NITRO_CORE } from '../support/upstream'
import { PKG, SETS, type SetName } from './helpers'

const TSC = join(PKG, 'node_modules', '.bin', 'tsc')
const DIST_TYPES = join(PKG, 'dist', 'index.d.ts')
const scratches: string[] = []

afterAll(() => {
  // Scratch is removed unless KEEP_SCRATCH=1 (then its paths are printed).
  for (const s of scratches) {
    if (process.env.KEEP_SCRATCH === '1') console.log(`scratch kept: ${s}`)
    else rmSync(s, { recursive: true, force: true })
  }
})

interface Run {
  scratch: string
  files: EmittedFile[]
  model: { contracts: ContractModel[]; types: Types; shapes: Shapes }
  status: number | null
  output: string
  specsBefore: Map<string, string>
}

function prepare(set: string, sources: readonly string[]): Run {
  const scratch = mkdtempSync(join(tmpdir(), `contracts-${set}-`))
  scratches.push(scratch)
  const contractsDir = join(scratch, 'contracts')
  mkdirSync(contractsDir)
  for (const source of sources) copyFileSync(source, join(contractsDir, basename(source)))
  const { model, diagnostics } = readContracts(sources.map((s) => join(contractsDir, basename(s))))
  expect(diagnostics).toEqual([])
  const moduleDir = join(scratch, 'module')
  const files = emitModule(model, { js: join(scratch, 'js'), specs: join(moduleDir, 'src'), swift: join(scratch, 'swift'), kotlin: join(scratch, 'kotlin') })
  for (const f of files) {
    mkdirSync(dirname(f.path), { recursive: true })
    writeFileSync(f.path, f.contents)
  }
  writeFileSync(join(moduleDir, 'nitro.json'), `${JSON.stringify(nitroConfig(), null, 2)}\n`)
  writeFileSync(join(moduleDir, 'package.json'), `${JSON.stringify({ name: 'contract-module', private: true, imports: { '#nitro/*': './nitrogen/generated/shared/javascript/*.cjs' } }, null, 2)}\n`)
  mkdirSync(join(moduleDir, 'node_modules'))
  symlinkSync(NITRO_CORE, join(moduleDir, 'node_modules', 'nitro-core'))
  const specsBefore = new Map(files.filter((f) => f.role === 'spec').map((f) => [f.path, f.contents]))
  const result = spawnSync(process.execPath, [NITROGEN, '.', '--out', 'nitrogen/generated'], { cwd: moduleDir, encoding: 'utf8' })
  const types = typeIndex(model.types)
  return { scratch, files, model: { contracts: model.contracts, types, shapes: moduleShapes(model.contracts, types) }, status: result.status, output: `${result.stdout}\n${result.stderr}`, specsBefore }
}

/** Every file name under a folder (names only, the limit applies to each name). */
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [e.name]))
const generated = (run: Run, ...parts: string[]) => join(run.scratch, 'module', 'nitrogen', 'generated', ...parts)
const kotlinDir = (run: Run) => generated(run, 'android', 'kotlin', ...moduleNames().kotlinCore.split('.'))
const uncomment = (line: string) => line.replace(/\/\*[^*]*\*\/ ?/g, '').trim()

/** Method lines of a nitrogen Swift protocol, as `func name(params) throws -> R`. */
function swiftProtocolMethods(text: string): string[] {
  const body = text.slice(text.indexOf('public protocol'), text.indexOf('public extension'))
  return body.split('\n').map(uncomment).filter((l) => /^(static )?func /.test(l))
}

/** Splits `prefix name(params) rest` with balanced parentheses; undefined when the line declares no function. */
function splitFunction(line: string, keyword: RegExp): { name: string; params: string; rest: string } | undefined {
  const head = line.match(keyword)
  if (head === null) return undefined
  const open = head.index! + head[0].length
  let depth = 1
  let i = open
  for (; i < line.length && depth > 0; i++) {
    if (line[i] === '(') depth++
    if (line[i] === ')') depth--
  }
  return { name: head[1]!, params: line.slice(open, i - 1), rest: line.slice(i).trim() }
}

/** Normalises an adapter or protocol Swift method line to `name(params) -> R` (Void when absent, parens dropped). */
function swiftSignature(line: string): string {
  const f = splitFunction(uncomment(line), /^(?:static )?func (\w+)\(/)
  if (f === undefined) return line
  const result = (f.rest.match(/^throws(?: -> (.*?))?\s*\{?$/)?.[1] ?? 'Void').replace(/^\((.*)\)$/, '$1')
  return `${f.name}(${f.params}) -> ${result}`
}

function kotlinSpecMethods(text: string): string[] {
  return text
    .split('\n')
    .map(uncomment)
    .filter((l) => /^abstract fun /.test(l) || /^fun \w+\(/.test(l))
}

function kotlinSignature(line: string): string {
  const f = splitFunction(uncomment(line), /^(?:abstract |override )?fun (\w+)\(/)
  if (f === undefined) return line
  const result = f.rest.match(/^: (.*?)(?:\s*=.*|\s*\{.*)?$/)?.[1] ?? 'Unit'
  return `${f.name}(${f.params}) -> ${result}`
}

/** The Swift field types of the React provider struct, as the emitters assume them. */
function expectedSwiftProviderFields(contract: ContractModel, types: Types, shapes: ReadonlyMap<string, ProvidedShape>): string[] {
  const params = (m: Exclude<Member, { kind: 'value' }>) => {
    const args = shapes.get(m.name)?.arguments
    return args ? `(${args.name})` : `(${m.parameters.map((p) => swiftWire(p.type, types, 'callbackParam')).join(', ')})`
  }
  const result = (m: Exclude<Member, { kind: 'value' | 'voidCall' }>, wire: string) => shapes.get(m.name)?.result?.name ?? wire
  return contract.members.flatMap((m) => {
    switch (m.kind) {
      case 'syncCall':
        return [`public let ${m.name}: any Callback<${params(m)}, ${result(m, swiftWire(m.result, types, 'callbackResult'))}>`]
      case 'promiseCall':
        return [`public let ${m.name}: any Callback<${params(m)}, any Promise<${m.result.kind === 'void' ? 'Void' : result(m, swiftWire(m.result, types, 'promiseResult'))}>>`]
      case 'voidCall':
        return [`public let ${m.name}: any Callback<${params(m)}, Void>`]
      case 'value': {
        const struct = shapes.get(m.name)?.value?.name
        return [
          `public let ${SPEC.valueGetter(m.name)}: any Callback<(), ${struct ?? swiftWire(m.type, types, 'callbackResult')}>`,
          `public let ${SPEC.valueListener(m.name)}: any Callback<(any Callback<(${struct ?? swiftWire(m.type, types, 'callbackParam')}), Void>), ${SPEC.valueSubscription}>`,
        ]
      }
    }
  })
}

function expectedKotlinProviderFields(contract: ContractModel, types: Types, shapes: ReadonlyMap<string, ProvidedShape>): string[] {
  const params = (m: Exclude<Member, { kind: 'value' }>) => {
    const args = shapes.get(m.name)?.arguments
    return args ? `(${SPEC.argumentParameter}: ${args.name})` : `(${m.parameters.map((p) => `${p.name}: ${kotlinWire(p.type, types, 'callbackParam')}`).join(', ')})`
  }
  const result = (m: Exclude<Member, { kind: 'value' | 'voidCall' }>, wire: string) => shapes.get(m.name)?.result?.name ?? wire
  return contract.members.flatMap((m) => {
    switch (m.kind) {
      case 'syncCall':
        return [`val ${m.name}: Callback<${params(m)} -> ${result(m, kotlinWire(m.result, types, 'callbackResult'))}>`]
      case 'promiseCall':
        return [`val ${m.name}: Callback<${params(m)} -> Promise<${m.result.kind === 'void' ? 'Unit' : result(m, kotlinWire(m.result, types, 'promiseResult'))}>>`]
      case 'voidCall':
        return [`val ${m.name}: Callback<${params(m)} -> Unit>`]
      case 'value': {
        const struct = shapes.get(m.name)?.value?.name
        return [
          `val ${SPEC.valueGetter(m.name)}: Callback<() -> ${struct ?? kotlinWire(m.type, types, 'callbackResult')}>`,
          `val ${SPEC.valueListener(m.name)}: Callback<(${SPEC.listenerParameter}: Callback<(${m.name}: ${struct ?? kotlinWire(m.type, types, 'callbackParam')}) -> Unit>) -> ${SPEC.valueSubscription}>`,
        ]
      }
    }
  })
}

/**
 * The README's React usage, typed against the generated sample halves and the package root. Each
 * `@ts-expect-error` line must stay an error.
 */
const SAMPLE_USAGE = `import { ContractError, consume, provide, providedValue, useContract, useProvide, useValue, type ValueRef } from '@gamitolab/contracts'
import { BackHandler } from './back-handler.contract.generated'
import { Loyalty } from './loyalty.contract.generated'
import { Orders } from './orders.contract.generated'
import { Shop, type Session } from './shop.contract.generated'

export function cart(hasUnsavedChanges: boolean): string {
  const shop = useContract(Shop)
  const ref: ValueRef<Session> = shop.session
  const session: Session | undefined = useValue(shop.session)
  const title: string = shop.translate('cart.title')
  const token: Promise<string> = shop.getAccessToken()
  useProvide(Orders, { showOrder(id) { const text: string = id; return text.length > 0 } })
  useProvide(BackHandler, { handleBack: () => true }, { enabled: hasUnsavedChanges })
  // @ts-expect-error showOrder returns a boolean
  useProvide(Orders, { showOrder: (id: string) => id })
  // @ts-expect-error the value hook gives undefined while nobody provides
  const sure: Session = useValue(shop.session)
  // @ts-expect-error translate takes a string
  shop.translate(1)
  void ref
  void token
  void sure
  return title + (session?.userId ?? '')
}

const points = providedValue(0)
export const provision = provide(Loyalty, { points, redeem: async (code) => { const text: string = code; void text } })
points.set(120)
// @ts-expect-error points holds a number
points.set('gold')
provide(Loyalty, { points: 5, redeem: async () => {} })
// @ts-expect-error every member must be provided
provide(Loyalty, { points: 5 })
consume(Shop).session.addListener((s) => { const id: string = s.userId; void id }).remove()
const failure = new ContractError({ reason: 'no-provider', contract: 'Shop' })
const reason: 'no-provider' | 'not-provided-here' | 'contract-mismatch' | 'runtime-gone' | 'wrong-thread' | 'timed-out' | 'provider-failed' | 'unknown-contract' = failure.reason
void reason
provision.withdraw()
`

for (const set of Object.keys(SETS) as SetName[]) {
  describe(`nitrogen on the ${set} specs`, () => {
    const run = prepare(set, SETS[set])
    const hybridClasses = [...run.model.contracts.map((c) => c.name), SPEC.registryClass, SPEC.registrationClass]
    const adapters = (role: EmittedFile['role']) => run.files.filter((f) => f.role === role).map((f) => f.contents).join('\n')

    test('nitrogen exits 0', () => {
      if (run.status !== 0) console.log(run.output)
      expect(run.status).toBe(0)
      expect(run.output).toContain(`Generated ${hybridClasses.length}/${hybridClasses.length} HybridObjects`)
    })

    test('nitrogen leaves the emitted spec files unchanged', () => {
      for (const [path, before] of run.specsBefore) expect(readFileSync(path, 'utf8')).toBe(before)
    })

    test('every hybrid class has its Swift protocol and Kotlin abstract class', () => {
      for (const name of hybridClasses) {
        expect(existsSync(generated(run, 'apple', 'swift', `Hybrid${name}Spec.swift`))).toBe(true)
        expect(existsSync(join(kotlinDir(run), `Hybrid${name}Spec.kt`))).toBe(true)
      }
    })

    test('every Swift protocol method is implemented with the same signature by the adapters', () => {
      const emitted = new Set(adapters('swift-core').split('\n').map(swiftSignature))
      for (const name of hybridClasses) {
        for (const line of swiftProtocolMethods(readFileSync(generated(run, 'apple', 'swift', `Hybrid${name}Spec.swift`), 'utf8'))) {
          expect({ name, signature: swiftSignature(line), found: emitted.has(swiftSignature(line)) }).toEqual({ name, signature: swiftSignature(line), found: true })
        }
      }
    })

    test('every Kotlin abstract method and companion method is overridden with the same signature', () => {
      const emitted = new Set(adapters('kotlin-core').split('\n').map(kotlinSignature))
      for (const name of hybridClasses) {
        for (const line of kotlinSpecMethods(readFileSync(join(kotlinDir(run), `Hybrid${name}Spec.kt`), 'utf8'))) {
          expect({ name, signature: kotlinSignature(line), found: emitted.has(kotlinSignature(line)) }).toEqual({ name, signature: kotlinSignature(line), found: true })
        }
      }
    })

    test('the React provider structs have the field types the adapters convert from', () => {
      for (const c of run.model.contracts) {
        const swift = readFileSync(generated(run, 'apple', 'swift', `${SPEC.providerStruct(c.name)}.swift`), 'utf8').split('\n').map(uncomment).filter((l) => l.startsWith('public let '))
        expect(swift).toEqual(expectedSwiftProviderFields(c, run.model.types, run.model.shapes.get(c.name)!))
        const kotlin = readFileSync(join(kotlinDir(run), `${SPEC.providerStruct(c.name)}.kt`), 'utf8')
        const fields = kotlin.slice(kotlin.indexOf(`data class ${SPEC.providerStruct(c.name)}(`), kotlin.indexOf(') {')).split('\n').map(uncomment).filter((l) => l.startsWith('val ')).map((l) => l.replace(/,$/, '').replace(/@\w+ /g, ''))
        expect(fields).toEqual(expectedKotlinProviderFields(c, run.model.types, run.model.shapes.get(c.name)!))
      }
    })

    test('every struct, generated argument and result structs included, has the field types the adapters convert from', () => {
      for (const t of withShapeStructs(run.model.types, run.model.shapes).values()) {
        if (t.kind !== 'struct') continue
        const swift = readFileSync(generated(run, 'apple', 'swift', `${t.name}.swift`), 'utf8').split('\n').map(uncomment).filter((l) => l.startsWith('public let '))
        expect(swift).toEqual(t.fields.map((f) => `public let ${f.name}: ${swiftWire(f.type, run.model.types, fieldPosition(f))}`))
        const kotlin = readFileSync(join(kotlinDir(run), `${t.name}.kt`), 'utf8')
        const fields = kotlin.slice(kotlin.indexOf(`data class ${t.name}(`), kotlin.indexOf(') {')).split('\n').map(uncomment).filter((l) => l.startsWith('val ')).map((l) => l.replace(/,$/, ''))
        expect(fields).toEqual(t.fields.map((f) => `val ${f.name}: ${kotlinWire(f.type, run.model.types, fieldPosition(f))}`))
      }
    })

    test('every nitrogen helper type the adapters name exists in nitrogen output', () => {
      const swiftFiles = new Set(readdirSync(generated(run, 'apple', 'swift')).map((f) => f.replace(/\.swift$/, '')))
      const kotlinFiles = new Set(readdirSync(kotlinDir(run)).map((f) => f.replace(/\.kt$/, '')))
      for (const name of adapters('swift-core').match(/Variant_\w+/g) ?? []) expect(swiftFiles.has(name)).toBe(true)
      for (const name of adapters('kotlin-core').match(/Variant_\w+/g) ?? []) expect(kotlinFiles.has(name)).toBe(true)
    })

    test('the predicted file names are the ones nitrogen generates (callbacks, promises, containers, records, variants, longest per identifier)', () => {
      const actual = new Set(walk(generated(run)))
      const predicted = predictFileNames(run.model.contracts, run.model.types, run.model.shapes).map((f) => f.name)
      expect(predicted.filter((n) => !actual.has(n)).sort()).toEqual([])
      expect([...actual].filter(isExactFamily).filter((n) => !predicted.includes(n)).sort()).toEqual([])
    })

    test(`the longest file name nitrogen generates is predicted and stays within ${FILE_NAME_MAX} bytes`, () => {
      const actual = walk(generated(run))
      const longestActual = Math.max(...actual.map(byteLength))
      const longestPredicted = Math.max(...predictFileNames(run.model.contracts, run.model.types, run.model.shapes).map((f) => byteLength(f.name)))
      console.log(`longest file name, ${set}: ${longestActual} bytes`)
      expect(longestPredicted).toBe(longestActual)
      expect(longestActual).toBeLessThanOrEqual(FILE_NAME_MAX)
    })

    test('the TypeScript half type-checks against the specs and the runtime\'s token type', () => {
      // On the samples, the React-side API is also checked from the caller's side.
      if (set === 'samples') writeFileSync(join(run.scratch, 'js', 'usage.ts'), SAMPLE_USAGE)
      writeFileSync(
        join(run.scratch, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ESNext',
            module: 'ESNext',
            moduleResolution: 'Bundler',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            verbatimModuleSyntax: true,
            resolvePackageJsonImports: true,
            experimentalDecorators: true,
            types: [],
            // The built declarations of the package entry (the `types` of package.json), so the generated half is
            // checked against the runtime's own ContractToken as an app gets it.
            paths: { '@gamitolab/contracts': [DIST_TYPES] },
          },
          include: ['js/*.ts'],
        }),
      )
      expect(existsSync(DIST_TYPES)).toBe(true)
      const result = spawnSync(TSC, ['-p', join(run.scratch, 'tsconfig.json')], { cwd: run.scratch, encoding: 'utf8' })
      expect(`${result.stdout}${result.stderr}`).toBe('')
      expect(result.status).toBe(0)
    })
  })
}
