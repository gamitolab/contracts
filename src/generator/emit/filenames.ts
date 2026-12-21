/**
 * Predicts the names of the files nitrogen generates for the emitted specs, so the generator can choose a wire
 * shape whose names stay short and refuse a contract whose names would still be too long, instead of
 * letting nitrogen fail with ENAMETOOLONG.
 *
 * Mirrors nitrogen (the `src/syntax` folder of the nitrogen package), read in code:
 * - Swift callback file: `CallbackType.specializationName` (types/CallbackType.ts:22-27, overridden identically in
 *   swift/types/SwiftCallbackType.ts:70-75), file `${specializationName}.swift` (swift/SwiftCallback.ts:116, 253).
 *   Parameters are wrapped for the bridge and the return type is the bridged result of the callback's own
 *   `Promise<R>` (SwiftCallbackType.ts:44-52); each callback therefore also generates that Promise's file.
 * - Swift promise file: `Promise_${escapeCppName(resultingType c++)}` (swift/types/SwiftPromiseType.ts:30-32),
 *   file name at swift/SwiftPromise.ts:11, 197.
 * - Swift containers: an array or optional whose element needs a generic context becomes
 *   `SwiftContainer_${escapeCppName(container c++)}` (swift/types/SwiftContainerType.ts:20-23, SwiftArrayType.ts:53-56,
 *   SwiftOptionalType.ts:53-56, wrapSwiftType.ts:77-83).
 * - Swift records: `Record_${key}_${value}` (types/RecordType.ts:15-22, swift/types/SwiftRecordType.ts:35-37).
 * - C++ code of the Swift-bridged types: `swift::String` (SwiftStringType.ts:44-46), `swift::Array<T>`
 *   (SwiftArrayType.ts:90-93), `swift::Optional<T>` (SwiftOptionalType.ts:88-94), `::<Module>::<Name>` for structs,
 *   enums, containers and records (SwiftStructType.ts:88-91, SwiftEnumType.ts:72-73, SwiftContainerType.ts:74-77,
 *   SwiftRecordType.ts:89-91), `::<Module>::<Name>_cxx` for variants (SwiftVariantType.ts:83-85), `Promise<T>`
 *   (SwiftPromiseType.ts:72-78), `Callback<R(params)>` without parameter names (SwiftCallbackType.ts:121-123,
 *   CallbackType.ts:51-73).
 * - Android: the JNI callback is `J${specializationName}` (kotlin/types/KotlinCallbackType.ts:51-58) over the plain
 *   C++ types (`std::string`, `std::vector`, `std::optional`, `std::unordered_map`, `std::variant`, the bare struct
 *   and enum names) and keeps the parameter names of nested callbacks as comments (CallbackType.ts:62).
 *
 * The Swift callback, promise, container and record names and the Android callback names are predicted exactly
 * (test/emit/nitrogen.test.ts compares them with nitrogen's output). Files named after a declared identifier
 * (structs, enums, hybrid classes) are predicted by their longest file (`Hybrid<C>Spec_cxx-Swift.hpp`,
 * `<Name>-Swift.hpp`); nitrogen's other files for the same identifier are shorter.
 */
import type { ContractModel, Member, NamedType, PrimitiveKind, StructType, TypeRef } from '../model'
import { SPEC, escapeCppName, moduleNames } from './names'
import { fieldPosition, losesUnionAlias, paramPosition, type Position, type Types } from './types'

/** The file-name limit of the file systems nitrogen and the builds write to (APFS, ext4, NTFS): 255 bytes. */
export const FILE_NAME_LIMIT = 255
/**
 * Bytes kept free under the limit for names the builds derive from a generated file: the Swift driver writes
 * `<stem>~partial.swiftsourceinfo` (24 bytes after the stem, 18 more than `.swift`) and Gradle's CMake objects
 * `<name>.cpp.o` (2 more than `.cpp`) [inferred from the tools' naming, not observed on this machine]. 25 bytes.
 */
export const FILE_NAME_MARGIN = 25
/** The longest generated file name the generator accepts: 230 bytes. */
export const FILE_NAME_MAX = FILE_NAME_LIMIT - FILE_NAME_MARGIN

/** The longest file nitrogen names after a hybrid class (observed): `Hybrid<C>Spec_cxx-Swift.hpp`. */
const hybridFile = (name: string) => `Hybrid${name}Spec_cxx-Swift.hpp`
/** The longest file nitrogen names after a struct, enum or variant (observed): `<Name>-Swift.hpp`. */
const typeFile = (name: string) => `${name}-Swift.hpp`

/** A type as nitrogen sees it in one position of a spec (named unions may have lost their alias there). */
export type Wire =
  | { k: 'prim'; p: PrimitiveKind | 'void' }
  | { k: 'opt'; t: Wire }
  | { k: 'arr'; t: Wire }
  | { k: 'rec'; t: Wire }
  | { k: 'struct' | 'enum'; n: string }
  | { k: 'union'; n: string | undefined; cases: PrimitiveKind[] }
  | { k: 'promise'; t: Wire }
  | { k: 'cb'; ret: Wire; params: { name: string; t: Wire }[] }

const VOID: Wire = { k: 'prim', p: 'void' }

/** The wire form of `t` in `position` (the alias rule of `types.ts`, `Position`). */
export function wireOf(t: TypeRef | { kind: 'void' }, position: Position, types: Types): Wire {
  switch (t.kind) {
    case 'void':
      return VOID
    case 'optional': {
      if (t.type.kind === 'named' && losesUnionAlias(position)) {
        const u = types.get(t.type.name)
        if (u?.kind === 'union') return { k: 'opt', t: { k: 'union', n: undefined, cases: primitiveCases(u) } }
      }
      return { k: 'opt', t: wireOf(t.type, 'inner', types) }
    }
    case 'array':
      return { k: 'arr', t: wireOf(t.element, 'inner', types) }
    case 'record':
      return { k: 'rec', t: wireOf(t.value, 'inner', types) }
    case 'named': {
      const type = types.get(t.name)
      if (type === undefined) throw new Error(`internal: the model has no type "${t.name}"`)
      if (type.kind === 'struct') return { k: 'struct', n: t.name }
      if (type.kind === 'union') return { k: 'union', n: t.name, cases: primitiveCases(type) }
      return { k: 'enum', n: t.name }
    }
    default:
      return { k: 'prim', p: t.kind }
  }
}

function primitiveCases(type: Extract<NamedType, { kind: 'union' }>): PrimitiveKind[] {
  return type.cases.map((c) => {
    if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error(`internal: union "${type.name}" has a non-primitive case`)
    return c.kind
  })
}

// ---------------------------------------------------------------------------------------------------------------
// C++ code of a type, as nitrogen writes it into the names

type Context = 'arg' | 'param' | 'return'
const ref = (code: string, ctx: Context) => (ctx === 'param' ? `const ${code}&` : code)
/** The core module whose files are being predicted; `predictFileNames` sets it. */
let M = moduleNames().core
const SWIFT_PRIMITIVE: Record<PrimitiveKind, string> = { string: 'String', number: 'Double', boolean: 'Bool', int64: 'Int64', uint64: 'UInt64', arrayBuffer: 'ArrayBuffer' }
const KOTLIN_PRIMITIVE: Record<PrimitiveKind, string> = { string: 'String', number: 'Double', boolean: 'Boolean', int64: 'Long', uint64: 'ULong', arrayBuffer: 'ArrayBuffer' }
const CXX_PRIMITIVE: Record<Exclude<PrimitiveKind, 'string' | 'arrayBuffer'> | 'void', string> = { number: 'double', boolean: 'bool', int64: 'int64_t', uint64: 'uint64_t', void: 'void' }

/** The name nitrogen gives a variant in Swift: its alias, or `Variant_` + the Swift case types (VariantType.ts:37-43). */
const swiftVariantName = (w: Extract<Wire, { k: 'union' }>) => w.n ?? escapeCppName(`Variant_${w.cases.map((c) => SWIFT_PRIMITIVE[c]).join('_')}`)
const kotlinVariantName = (w: Extract<Wire, { k: 'union' }>) => w.n ?? escapeCppName(`Variant_${w.cases.map((c) => KOTLIN_PRIMITIVE[c]).join('_')}`)

/** Whether a Swift-bridged type needs a generic context (`requiresSwiftGenericContext` in swift/types/*.ts). */
function needsGeneric(w: Wire): boolean {
  switch (w.k) {
    case 'prim':
      return w.p === 'arrayBuffer' // SwiftDirectType.ts:67-69: only ArrayBuffer (an imported C++ record)
    case 'opt':
    case 'arr':
      return needsGeneric(w.t)
    default:
      return true
  }
}

/** C++ code of the Swift-bridged form of `w`; `bridged` wraps a top-level array or optional in its container. */
function swiftCxx(w: Wire, ctx: Context, bridged: boolean): string {
  switch (w.k) {
    case 'prim':
      if (w.p === 'string') return ref('swift::String', ctx)
      if (w.p === 'arrayBuffer') return ref('ArrayBuffer', ctx)
      return CXX_PRIMITIVE[w.p]
    case 'struct':
      return ref(`::${M}::${w.n}`, ctx)
    case 'enum':
      return `::${M}::${w.n}`
    case 'union':
      return ref(`::${M}::${swiftVariantName(w)}_cxx`, ctx)
    case 'opt':
    case 'arr': {
      const raw = swiftRaw(w)
      return ref(bridged && needsGeneric(w.t) ? `::${M}::${containerName(w)}` : raw, ctx)
    }
    case 'rec':
      return ref(`::${M}::${recordName(w)}`, ctx)
    case 'promise':
      return ref(`Promise<${swiftCxx(w.t, 'arg', true)}>`, ctx)
    case 'cb':
      return ref(`Callback<${swiftCxx(w.ret, 'return', true)}(${w.params.map((p) => swiftCxx(p.t, 'param', true)).join(', ')})>`, ctx)
  }
}

const swiftRaw = (w: Extract<Wire, { k: 'opt' | 'arr' }>) => `swift::${w.k === 'opt' ? 'Optional' : 'Array'}<${swiftCxx(w.t, 'arg', false)}>`
const containerName = (w: Extract<Wire, { k: 'opt' | 'arr' }>) => `SwiftContainer_${escapeCppName(swiftRaw(w))}`
const recordName = (w: Extract<Wire, { k: 'rec' }>) => `Record_${escapeCppName('swift::String')}_${escapeCppName(swiftCxx(w.t, 'arg', false))}`

/** Plain C++ code of `w` (the Android names); nested callbacks keep their parameter names as comments. */
function cxx(w: Wire, ctx: Context): string {
  switch (w.k) {
    case 'prim':
      if (w.p === 'string') return ref('std::string', ctx)
      if (w.p === 'arrayBuffer') return ref('ArrayBuffer', ctx)
      return CXX_PRIMITIVE[w.p]
    case 'struct':
      return ref(w.n, ctx)
    case 'enum':
      return w.n
    case 'union':
      return ref(`std::variant<${[...new Set(w.cases.map((c) => cxx({ k: 'prim', p: c }, 'arg')))].join(', ')}>`, ctx)
    case 'opt':
      return ref(`std::optional<${cxx(w.t, 'arg')}>`, ctx)
    case 'arr':
      return ref(`std::vector<${cxx(w.t, 'arg')}>`, ctx)
    case 'rec':
      return ref(`std::unordered_map<std::string, ${cxx(w.t, 'arg')}>`, ctx)
    case 'promise':
      return ref(`Promise<${cxx(w.t, 'arg')}>`, ctx)
    case 'cb':
      return ref(`Callback<${cxx(w.ret, 'return')}(${w.params.map((p) => `${cxx(p.t, 'param')} /* ${p.name} */`).join(', ')})>`, ctx)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// File names

/** A generated file name and why it exists (the contract and member that bring it), for the refusal message. */
export interface PredictedFile {
  name: string
  contract?: string
  member?: string
}

class Collector {
  constructor(
    readonly files = new Map<string, PredictedFile>(),
    private readonly origin: { contract?: string; member?: string } = {},
  ) {}
  at(origin: { contract?: string; member?: string }): Collector {
    return new Collector(this.files, origin)
  }
  add(name: string) {
    if (!this.files.has(name)) this.files.set(name, { name, ...this.origin })
  }
}

/** Swift files of `w` in a bridged position (a callback parameter or result, a promise result, a method). */
function swiftFiles(w: Wire, out: Collector, bridged = true): void {
  switch (w.k) {
    case 'opt':
    case 'arr':
      if (bridged && needsGeneric(w.t)) {
        const name = containerName(w)
        out.add(`${name}.swift`)
        out.add(`${name}-Swift.hpp`)
        out.add(`${name}-Swift.cpp`)
      }
      return swiftFiles(w.t, out, false)
    case 'rec': {
      const name = recordName(w)
      out.add(`${name}.swift`)
      out.add(`${name}-Swift.hpp`)
      out.add(`${name}-Swift.cpp`)
      return swiftFiles(w.t, out, false)
    }
    case 'union': {
      // A named union gets its files only where its alias survives (observed: `Amount` used only as `a?: Amount`
      // gives no `Amount` file); the anonymous form gets `Variant_<cases>`.
      const name = swiftVariantName(w)
      if (w.n !== undefined) return out.add(typeFile(name))
      out.add(`${name}.swift`)
      out.add(`${name}-Swift.hpp`)
      out.add(`${name}-Swift.cpp`)
      return
    }
    case 'promise':
      out.add(`Promise_${escapeCppName(swiftCxx(w.t, 'arg', true))}.swift`)
      return swiftFiles(w.t, out)
    case 'cb':
      out.add(`Callback_${[w.ret, ...w.params.map((p) => p.t)].map((t) => escapeCppName(swiftCxx(t, 'arg', true))).join('_')}.swift`)
      swiftFiles({ k: 'promise', t: w.ret }, out)
      for (const p of w.params) swiftFiles(p.t, out)
      return
    default:
      return
  }
}

/** Android files of `w`: the Kotlin callback class and its JNI header and source. */
function androidFiles(w: Wire, out: Collector): void {
  switch (w.k) {
    case 'opt':
    case 'arr':
    case 'rec':
    case 'promise':
      return androidFiles(w.t, out)
    case 'union':
      if (w.n === undefined) {
        const name = kotlinVariantName(w)
        out.add(`${name}.kt`)
        out.add(`J${name}.hpp`)
        out.add(`J${name}.cpp`)
      }
      return
    case 'cb': {
      const name = `Callback_${[w.ret, ...w.params.map((p) => p.t)].map((t) => escapeCppName(cxx(t, 'arg'))).join('_')}`
      out.add(`${name}.kt`)
      out.add(`J${name}.hpp`)
      out.add(`J${name}.cpp`)
      androidFiles(w.ret, out)
      for (const p of w.params) androidFiles(p.t, out)
      return
    }
    default:
      return
  }
}

/** Files of a type in a position nitrogen does not bridge: method parameters and results, struct fields. */
function rawFiles(w: Wire, out: Collector): void {
  swiftFiles(w, out, false)
  androidFiles(w, out)
}

function typeFiles(w: Wire, out: Collector): void {
  swiftFiles(w, out)
  androidFiles(w, out)
}

// ---------------------------------------------------------------------------------------------------------------
// What the emitted specs contain

type CallMember = Exclude<Member, { kind: 'value' }>

/**
 * How a React-provided member crosses: direct, or with an argument struct and/or a result struct (call
 * members), or with a value struct carrying the value (value members).
 */
export interface ProvidedShape {
  arguments?: StructType
  result?: StructType
  value?: StructType
}

/** The wire type of the stored function of a React-provided call member in `shape`. */
export function providedFunction(m: CallMember, shape: ProvidedShape, types: Types): Wire {
  const params = shape.arguments
    ? [{ name: SPEC.argumentParameter, t: { k: 'struct', n: shape.arguments.name } as Wire }]
    : m.parameters.map((p) => ({ name: p.name, t: wireOf(p.type, 'callbackParam', types) }))
  const result: Wire = shape.result ? { k: 'struct', n: shape.result.name } : m.kind === 'voidCall' ? VOID : wireOf(m.result, m.kind === 'promiseCall' ? 'promiseResult' : 'callbackResult', types)
  const ret: Wire = m.kind === 'promiseCall' ? { k: 'promise', t: result } : result
  return { k: 'cb', ret, params }
}

/** The names nitrogen generates for one stored function, the input of the wire shape choice. */
export function providedFunctionFiles(m: CallMember, shape: ProvidedShape, types: Types): string[] {
  const out = new Collector()
  typeFiles(providedFunction(m, shape, types), out)
  return [...out.files.keys()]
}

const valueListener = (member: string, t: Wire, position: 'host' | 'provided'): Wire => {
  const inner: Wire = { k: 'cb', ret: VOID, params: [{ name: member, t }] }
  return position === 'host' ? inner : { k: 'cb', ret: { k: 'struct', n: SPEC.valueSubscription }, params: [{ name: SPEC.listenerParameter, t: inner }] }
}

/** The stored getter and listener of a React-provided value member in `shape`. */
export function providedValueFunctions(m: Extract<Member, { kind: 'value' }>, shape: ProvidedShape, types: Types): Wire[] {
  const struct: Wire | undefined = shape.value ? { k: 'struct', n: shape.value.name } : undefined
  return [
    { k: 'cb', ret: struct ?? wireOf(m.type, 'callbackResult', types), params: [] },
    valueListener(m.name, struct ?? wireOf(m.type, 'callbackParam', types), 'provided'),
  ]
}

/** The names nitrogen generates for the stored getter and listener of a value member. */
export function providedValueFiles(m: Extract<Member, { kind: 'value' }>, shape: ProvidedShape, types: Types): string[] {
  const out = new Collector()
  for (const w of providedValueFunctions(m, shape, types)) typeFiles(w, out)
  return [...out.files.keys()]
}

function memberFiles(contract: ContractModel, m: Member, shapes: ReadonlyMap<string, ProvidedShape>, types: Types, out: Collector): void {
  if (m.kind === 'value') {
    // Host class: getter (no specialisation) and listener taking a callback; provider struct: getter and listener.
    rawFiles(wireOf(m.type, 'result', types), out)
    typeFiles(valueListener(m.name, wireOf(m.type, 'callbackParam', types), 'host'), out)
    for (const w of providedValueFunctions(m, shapes.get(m.name) ?? {}, types)) typeFiles(w, out)
    return
  }
  for (const p of m.parameters) rawFiles(wireOf(p.type, paramPosition(p), types), out)
  if (m.kind === 'syncCall') rawFiles(wireOf(m.result, 'result', types), out)
  if (m.kind === 'promiseCall') typeFiles({ k: 'promise', t: wireOf(m.result, 'promiseResult', types) }, out)
  typeFiles(providedFunction(m, shapes.get(m.name) ?? {}, types), out)
}

/** A struct field is not a bridged position (observed: the field `nested: Blob[]` gives no container). */
function structFiles(type: StructType, types: Types, out: Collector): void {
  for (const f of type.fields) rawFiles(wireOf(f.type, fieldPosition(f), types), out)
  out.add(typeFile(type.name))
}

/**
 * Every file name nitrogen generates for `contracts` with the given React-provided shapes (keyed by contract, then
 * member), each with the contract and member that bring it. For a declared identifier only its longest file is
 * listed.
 */
export function predictFileNames(contracts: readonly ContractModel[], types: Types, shapes: ReadonlyMap<string, ReadonlyMap<string, ProvidedShape>>, core: string = moduleNames().core): PredictedFile[] {
  M = core
  const root = new Collector()
  for (const c of contracts) {
    const cShapes = shapes.get(c.name) ?? new Map()
    const out = root.at({ contract: c.name })
    out.add(hybridFile(c.name))
    out.add(typeFile(SPEC.providerStruct(c.name)))
    for (const m of c.members) memberFiles(c, m, cShapes, types, root.at({ contract: c.name, member: m.name }))
    for (const shape of cShapes.values()) {
      for (const s of [shape.arguments, shape.result, shape.value]) if (s !== undefined) structFiles(s, types, out)
    }
    for (const t of c.types) {
      if (t.kind === 'struct') structFiles(t, types, out)
      else if (t.kind !== 'union') out.add(typeFile(t.name))
    }
  }
  // The module-wide classes and the value subscription.
  for (const name of [SPEC.registryClass, SPEC.registrationClass]) root.add(hybridFile(name))
  // The two functions JavaScript hands to `connect`.
  typeFiles({ k: 'cb', ret: VOID, params: [] }, root)
  typeFiles({ k: 'cb', ret: VOID, params: [{ name: 'id', t: { k: 'prim', p: 'string' } }, { name: 'isActive', t: { k: 'prim', p: 'boolean' } }] }, root)
  // `ValueSubscription` reaches nitrogen only through a value listener (observed).
  if (contracts.some((c) => c.members.some((m) => m.kind === 'value'))) {
    root.add(typeFile(SPEC.valueSubscription))
  }
  typeFiles({ k: 'opt', t: { k: 'prim', p: 'string' } }, root)
  return [...root.files.values()]
}

/** The exactly predicted names (callbacks, promises, containers, records, variants), for the comparison test. */
export const isExactFamily = (name: string) => /^(J?Callback_|Promise_|SwiftContainer_|Record_|J?Variant_)/.test(name)

export const byteLength = (name: string) => Buffer.byteLength(name, 'utf8')
