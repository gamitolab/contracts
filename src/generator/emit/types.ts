/**
 * How each type of the model is written in the Nitro spec, in Swift and in Kotlin (app-facing and wire), and how a
 * value converts between the app-facing type and nitrogen's wire type. The translation table of the report is this
 * file.
 */
import type { NamedType, PrimitiveKind, TypeRef } from '../model'
import { enumEntryName, KOTLIN, SPEC, SWIFT } from './names'
import type { NitroLine } from './nitro'

/** The named types of a module, by name, as the line of Nitro it is written for sees them (1.0 when it says none). */
export type Types = ReadonlyMap<string, NamedType> & { readonly line?: NitroLine; readonly wireNames?: ReadonlyMap<string, string> }

/**
 * Nitrogen numbers the cases of a union in an order of its own (`compareLooselyness`): a text and a number go last,
 * the hardest ones to tell apart in JavaScript, and the others stay as they were declared.
 */
const looseness = (type: TypeRef) => (type.kind === 'string' || type.kind === 'number' ? 1 : 0)

/**
 * Unions of the same types are one type in C++, and nitrogen names what it writes for a callback after C++: with a name
 * each, the file of the second one replaces the file of the first. So in the Nitro files they all have one name, the
 * first of theirs, and the adapters convert each one to and from it.
 */
function unionNames(types: readonly NamedType[]): Map<string, string> {
  const first = new Map<string, string>()
  const names = new Map<string, string>()
  for (const t of [...types].sort((a, b) => a.name.localeCompare(b.name))) {
    if (t.kind !== 'union') continue
    const cases = t.cases.map((c) => c.kind).join()
    if (!first.has(cases)) first.set(cases, t.name)
    names.set(t.name, first.get(cases)!)
  }
  return names
}

export function typeIndex(types: readonly NamedType[], line: NitroLine = '1.0'): Types {
  const seen = types.map((t): NamedType => (t.kind === 'union' ? { ...t, cases: [...t.cases].sort((a, b) => looseness(a) - looseness(b)) } : t))
  return Object.assign(new Map(seen.map((t) => [t.name, t])), { line, wireNames: unionNames(seen) })
}

/** The name of a type in the Nitro files. */
export const wireName = (name: string, types: Types) => types.wireNames?.get(name) ?? name

function named(types: Types, name: string): NamedType {
  const type = types.get(name)
  if (type === undefined) throw new Error(`internal: the model has no type "${name}"`)
  return type
}

const isUnion = (t: TypeRef, types: Types): t is { kind: 'named'; name: string } => t.kind === 'named' && named(types, t.name).kind === 'union'

/** `U`, the name in the contract, when `t` is `U | undefined` and `U` is a named union of types. */
const optionalUnion = (t: TypeRef, types: Types) => (t.kind === 'optional' && isUnion(t.type, types) ? t.type.name : undefined)

/**
 * The same, when nitrogen names it apart from `U`. The spec declares `U | undefined` as a type of its own
 * (`SPEC.optionalUnion`): written in place, nitrogen names it `U` or after its cases depending on where it is, and with
 * Nitro 0.37 on what it read before. Declared, it is `U` with Nitro 1.0 and the name of the declaration with 0.37.
 */
const renamedUnion = (t: TypeRef, types: Types) => (types.line === '0.37' ? optionalUnion(t, types) : undefined)

/**
 * The type a listener of JavaScript takes for a value of type `t`. With Nitro 0.37 what nitrogen writes in Swift for a
 * function that takes a union does not compile, and for one that takes an optional union it does.
 */
export const listened = (t: TypeRef, types: Types): TypeRef => (types.line === '0.37' && isUnion(t, types) ? { kind: 'optional', type: t } : t)

// ---------------------------------------------------------------------------------------------------------------
// Nitro spec (TypeScript)

const SPEC_PRIMITIVE: Record<PrimitiveKind, string> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  int64: SPEC.int64,
  uint64: SPEC.uint64,
  arrayBuffer: 'ArrayBuffer',
}

/** Writes the types of a spec, and collects the optional unions it names, so the file declares exactly those. */
export class SpecTypes {
  readonly optionalUnions = new Set<string>()
  constructor(readonly types: Types) {}

  type(t: TypeRef): string {
    const optional = optionalUnion(t, this.types)
    if (optional !== undefined) {
      const union = wireName(optional, this.types)
      this.optionalUnions.add(union)
      return SPEC.optionalUnion(union)
    }
    switch (t.kind) {
      case 'optional':
        return `${this.type(t.type)} | undefined`
      case 'array':
        return `${this.type(t.element)}[]`
      case 'record':
        return `Record<string, ${this.type(t.value)}>`
      case 'named':
        return wireName(t.name, this.types)
      default:
        return SPEC_PRIMITIVE[t.kind]
    }
  }

  /** A parameter or a field, with its `?` where the contract has one. */
  field({ name, type, questionToken }: { name: string; type: TypeRef; questionToken: boolean }): string {
    if (!questionToken || type.kind !== 'optional') return `${name}: ${this.type(type)}`
    return `${name}?: ${this.type(optionalUnion(type, this.types) === undefined ? type.type : type)}`
  }

  /** The declarations of the optional unions named so far. */
  declarations(): string[] {
    return [...this.optionalUnions].sort().map((union) => `export type ${SPEC.optionalUnion(union)} = ${union} | undefined`)
  }
}

/** Which nitro-core 64-bit types a type reaches, for the spec's imports. */
export function usesKinds(t: TypeRef, types: Types, kinds: Set<PrimitiveKind>, seen = new Set<string>()): void {
  switch (t.kind) {
    case 'optional':
      return usesKinds(t.type, types, kinds, seen)
    case 'array':
      return usesKinds(t.element, types, kinds, seen)
    case 'record':
      return usesKinds(t.value, types, kinds, seen)
    case 'named': {
      if (seen.has(t.name)) return
      seen.add(t.name)
      const type = named(types, t.name)
      if (type.kind === 'struct') for (const f of type.fields) usesKinds(f.type, types, kinds, seen)
      if (type.kind === 'union') for (const c of type.cases) usesKinds(c, types, kinds, seen)
      return
    }
    default:
      kinds.add(t.kind)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Swift

const SWIFT_FACADE_PRIMITIVE: Record<PrimitiveKind, string> = {
  string: 'String',
  number: 'Double',
  boolean: 'Bool',
  int64: 'Int64',
  uint64: 'UInt64',
  arrayBuffer: 'Data',
}

const SWIFT_WIRE_PRIMITIVE: Record<PrimitiveKind, string> = { ...SWIFT_FACADE_PRIMITIVE, arrayBuffer: 'ArrayBuffer' }

const KOTLIN_FACADE_PRIMITIVE: Record<PrimitiveKind, string> = {
  string: 'String',
  number: 'Double',
  boolean: 'Boolean',
  int64: 'Long',
  uint64: 'ULong',
  arrayBuffer: 'ByteArray',
}

const KOTLIN_WIRE_PRIMITIVE: Record<PrimitiveKind, string> = { ...KOTLIN_FACADE_PRIMITIVE, arrayBuffer: 'ArrayBuffer' }

/** The app-facing Swift type. */
export function swiftFacade(t: TypeRef): string {
  switch (t.kind) {
    case 'optional':
      return `${swiftFacade(t.type)}?`
    case 'array':
      return `[${swiftFacade(t.element)}]`
    case 'record':
      return `[String: ${swiftFacade(t.value)}]`
    case 'named':
      return t.name
    default:
      return SWIFT_FACADE_PRIMITIVE[t.kind]
  }
}

/** The Swift type nitrogen generates for `t`. */
export function swiftWire(t: TypeRef, types: Types): string {
  const union = renamedUnion(t, types)
  if (union !== undefined) return `${SPEC.optionalUnion(wireName(union, types))}?`
  switch (t.kind) {
    case 'optional':
      return `${swiftWire(t.type, types)}?`
    case 'array':
      return `[${swiftWire(t.element, types)}]`
    case 'record':
      return `Dictionary<String, ${swiftWire(t.value, types)}>`
    case 'named':
      return wireName(t.name, types)
    default:
      return SWIFT_WIRE_PRIMITIVE[t.kind]
  }
}

/** The app-facing Kotlin type. */
export function kotlinFacade(t: TypeRef): string {
  switch (t.kind) {
    case 'optional':
      return `${kotlinFacade(t.type)}?`
    case 'array':
      return `List<${kotlinFacade(t.element)}>`
    case 'record':
      return `Map<String, ${kotlinFacade(t.value)}>`
    case 'named':
      return t.name
    default:
      return KOTLIN_FACADE_PRIMITIVE[t.kind]
  }
}

const KOTLIN_PRIMITIVE_ARRAY: Partial<Record<PrimitiveKind, string>> = { number: 'DoubleArray', boolean: 'BooleanArray', int64: 'LongArray' }

/** A Kotlin struct of Nitro 0.37 keeps a `UInt64` as the `Long` with the same bits. Everywhere else it is a `ULong`, as in 1.0. */
const crossesAsLong = (kind: PrimitiveKind, types: Types, inStruct: boolean) => kind === 'uint64' && types.line === '0.37' && inStruct

/** The Kotlin type nitrogen generates for `t`, which is the type of a struct's field or not. */
export function kotlinWire(t: TypeRef, types: Types, inStruct = false): string {
  const union = renamedUnion(t, types)
  if (union !== undefined) return `${SPEC.optionalUnion(wireName(union, types))}?`
  switch (t.kind) {
    case 'optional':
      return `${kotlinWire(t.type, types, inStruct)}?`
    case 'array': {
      const element = t.element
      if (element.kind !== 'optional' && element.kind !== 'array' && element.kind !== 'record' && element.kind !== 'named') {
        const primitive = KOTLIN_PRIMITIVE_ARRAY[element.kind]
        if (primitive !== undefined) return primitive
      }
      return `Array<${kotlinWire(element, types)}>`
    }
    case 'record':
      return `Map<String, ${kotlinWire(t.value, types)}>`
    case 'named':
      return wireName(t.name, types)
    default:
      return KOTLIN_WIRE_PRIMITIVE[crossesAsLong(t.kind, types, inStruct) ? 'int64' : t.kind]
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Conversions between the app-facing type and the wire type

export type Direction = 'toWire' | 'toFacade'

/** A conversion helper an expression needs: one per named type and direction. */
export interface Helper {
  name: string
  type: string
  /** The type on Nitro's side. */
  wire: string
  direction: Direction
  /** It converts `U | undefined`, whose name is not the one of `U` (`renamedUnion`). */
  optional: boolean
}

/** Collects the helpers the emitted expressions call, so a file declares exactly those. */
export class HelperSet {
  readonly helpers = new Map<string, Helper>()
  constructor(
    readonly language: 'swift' | 'kotlin',
    readonly types: Types,
    /** The Swift module or Kotlin package of the app-facing types, which an adapter writes in front of them. */
    readonly facade: string,
  ) {}

  use(type: string, direction: Direction, optional = false): string {
    const nameOf = (type: string) => (optional ? SPEC.optionalUnion(type) : type)
    const name = (this.language === 'swift' ? SWIFT : KOTLIN)[direction](nameOf(type))
    if (!this.helpers.has(name)) {
      this.helpers.set(name, { name, type, wire: nameOf(wireName(type, this.types)), direction, optional })
      // A struct helper converts its fields: register what they need now, so the set is closed.
      const t = named(this.types, type)
      if (t.kind === 'struct') {
        for (const f of t.fields) {
          if (this.language === 'swift') swiftConvert(f.type, 'x', direction, this)
          else kotlinConvert(f.type, 'x', direction, this, true)
        }
      }
    }
    return name
  }
}

/** Whether converting `t` toward the wire can throw in Swift (`ArrayBuffer.copy(data:)` throws). */
export function swiftCanThrow(t: TypeRef, types: Types, seen = new Set<string>()): boolean {
  switch (t.kind) {
    case 'optional':
      return swiftCanThrow(t.type, types, seen)
    case 'array':
      return swiftCanThrow(t.element, types, seen)
    case 'record':
      return swiftCanThrow(t.value, types, seen)
    case 'named': {
      if (seen.has(t.name)) return false
      seen.add(t.name)
      const type = named(types, t.name)
      if (type.kind === 'struct') return type.fields.some((f) => swiftCanThrow(f.type, types, seen))
      if (type.kind === 'union') return type.cases.some((c) => swiftCanThrow(c, types, seen))
      return false
    }
    default:
      return t.kind === 'arrayBuffer'
  }
}

/** Whether `t` needs any conversion in Swift (named types and `ArrayBuffer` do; primitives and their containers do not). */
function swiftNeedsConversion(t: TypeRef): boolean {
  switch (t.kind) {
    case 'optional':
      return swiftNeedsConversion(t.type)
    case 'array':
      return swiftNeedsConversion(t.element)
    case 'record':
      return swiftNeedsConversion(t.value)
    case 'named':
      return true
    default:
      return t.kind === 'arrayBuffer'
  }
}

/**
 * A Swift expression that converts `expr` of type `t` in `direction`. Throwing conversions carry their own `try`
 * (only toward the wire, and only when `t` reaches an `ArrayBuffer`).
 */
export function swiftConvert(t: TypeRef, expr: string, direction: Direction, helpers: HelperSet): string {
  if (!swiftNeedsConversion(t)) return expr
  const tryPrefix = direction === 'toWire' && swiftCanThrow(t, helpers.types) ? 'try ' : ''
  const union = renamedUnion(t, helpers.types)
  if (union !== undefined) return `${tryPrefix}${helpers.use(union, direction, true)}(${expr})`
  switch (t.kind) {
    case 'optional':
      return `${tryPrefix}${expr}.map { ${swiftConvert(t.type, '$0', direction, helpers)} }`
    case 'array':
      return `${tryPrefix}${expr}.map { ${swiftConvert(t.element, '$0', direction, helpers)} }`
    case 'record':
      return `${tryPrefix}${expr}.mapValues { ${swiftConvert(t.value, '$0', direction, helpers)} }`
    case 'named':
      return `${tryPrefix}${helpers.use(t.name, direction)}(${expr})`
    default:
      // arrayBuffer
      return direction === 'toWire' ? `try ArrayBuffer.copy(data: ${expr})` : `${expr}.toData(copyIfNeeded: true)`
  }
}

/** The Swift helper functions of `helpers`, in name order. */
export function swiftHelpers(helpers: HelperSet): string[] {
  const out: string[] = []
  for (const h of [...helpers.helpers.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const type = named(helpers.types, h.type)
    const facade = `${helpers.facade}.${h.type}`
    const from = h.direction === 'toWire' ? facade : h.wire
    const to = h.direction === 'toWire' ? h.wire : facade
    const mark = h.optional ? '?' : ''
    const throws = h.direction === 'toWire' && swiftCanThrow({ kind: 'named', name: h.type }, helpers.types) ? ' throws' : ''
    let body: string[]
    switch (type.kind) {
      case 'struct': {
        const args = type.fields.map((f) => `${f.name}: ${swiftConvert(f.type, `value.${f.name}`, h.direction, helpers)}`)
        body = [`${to}(${args.join(', ')})`]
        break
      }
      case 'stringEnum':
        body = h.direction === 'toWire' ? [`${to}(fromString: value.rawValue)!`] : [`${to}(rawValue: value.stringValue)!`]
        break
      case 'numericEnum':
        body = [`${to}(rawValue: value.rawValue)!`]
        break
      case 'union': {
        body = ['switch value {', ...(h.optional ? ['case nil: return nil'] : [])]
        type.cases.forEach((c, i) => {
          if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
          const facadeCase = SWIFT.unionCase[c.kind]
          const wireCase = SWIFT.variantCases[i]!
          const [fromCase, toCase] = h.direction === 'toWire' ? [facadeCase, wireCase] : [wireCase, facadeCase]
          body.push(`case .${fromCase}(let inner)${mark}: return .${toCase}(${swiftConvert(c, 'inner', h.direction, helpers)})`)
        })
        body.push('}')
        break
      }
    }
    out.push(`fileprivate func ${h.name}(_ value: ${from}${mark})${throws} -> ${to}${mark} {`, ...body.map((l) => `  ${l}`), '}')
  }
  return out
}

/** Whether `t` needs any conversion in Kotlin (arrays always do: `List` on the app side, arrays on the wire). */
function kotlinNeedsConversion(t: TypeRef, types: Types, inStruct: boolean): boolean {
  switch (t.kind) {
    case 'optional':
      return kotlinNeedsConversion(t.type, types, inStruct)
    case 'array':
      return true
    case 'record':
      return kotlinNeedsConversion(t.value, types, false)
    case 'named':
      return true
    default:
      return t.kind === 'arrayBuffer' || crossesAsLong(t.kind, types, inStruct)
  }
}

const KOTLIN_TO_PRIMITIVE_ARRAY: Partial<Record<PrimitiveKind, string>> = { number: 'toDoubleArray', boolean: 'toBooleanArray', int64: 'toLongArray' }

/** A Kotlin expression that converts `expr` of type `t`, which is the type of a struct's field or not, in `direction`. */
export function kotlinConvert(t: TypeRef, expr: string, direction: Direction, helpers: HelperSet, inStruct = false): string {
  if (!kotlinNeedsConversion(t, helpers.types, inStruct)) return expr
  const union = renamedUnion(t, helpers.types)
  if (union !== undefined) return `${helpers.use(union, direction, true)}(${expr})`
  switch (t.kind) {
    case 'optional':
      return `${expr}?.let { ${kotlinConvert(t.type, 'it', direction, helpers, inStruct)} }`
    case 'array': {
      const element = t.element
      const inner = kotlinConvert(element, 'it', direction, helpers)
      if (direction === 'toFacade') return inner === 'it' ? `${expr}.toList()` : `${expr}.map { ${inner} }`
      const primitive = element.kind !== 'optional' && element.kind !== 'array' && element.kind !== 'record' && element.kind !== 'named' ? KOTLIN_TO_PRIMITIVE_ARRAY[element.kind] : undefined
      if (primitive !== undefined) return `${expr}.${primitive}()`
      return inner === 'it' ? `${expr}.toTypedArray()` : `${expr}.map { ${inner} }.toTypedArray()`
    }
    case 'record':
      return `${expr}.mapValues { ${kotlinConvert(t.value, 'it.value', direction, helpers)} }`
    case 'named':
      return `${helpers.use(t.name, direction)}(${expr})`
    case 'uint64':
      return `${expr}.${direction === 'toWire' ? 'toLong' : 'toULong'}()`
    default:
      // arrayBuffer
      return direction === 'toWire' ? `ArrayBuffer.copy(java.nio.ByteBuffer.wrap(${expr}))` : `${expr}.toByteArray()`
  }
}

/** The Kotlin helper functions of `helpers`, in name order. */
export function kotlinHelpers(helpers: HelperSet): string[] {
  const out: string[] = []
  for (const h of [...helpers.helpers.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const type = named(helpers.types, h.type)
    const facade = `${helpers.facade}.${h.type}`
    const from = h.direction === 'toWire' ? facade : h.wire
    const to = h.direction === 'toWire' ? h.wire : facade
    const mark = h.optional ? '?' : ''
    let body: string[]
    switch (type.kind) {
      case 'struct': {
        const args = type.fields.map((f) => kotlinConvert(f.type, `value.${f.name}`, h.direction, helpers, true))
        body = [`${to}(${args.join(', ')})`]
        break
      }
      case 'stringEnum':
        // Entry by entry: both enums have the same ones, and only Nitro 1.0 gives its own a text.
        body = ['when (value) {', ...type.values.map((v) => `  ${from}.${enumEntryName(v)} -> ${to}.${enumEntryName(v)}`), '}']
        break
      case 'numericEnum':
        body = [`${to}.values().first { it.value == value.value }`]
        break
      case 'union': {
        body = ['when (value) {', ...(h.optional ? ['  null -> null'] : [])]
        type.cases.forEach((c, i) => {
          if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
          const facadeCase = `${facade}.${KOTLIN.unionCase[c.kind]}`
          const wireCase = `${h.wire}.${KOTLIN.variantCases[i]!}`
          const [fromCase, toCase] = h.direction === 'toWire' ? [facadeCase, wireCase] : [wireCase, facadeCase]
          body.push(`  is ${fromCase} -> ${toCase}(${kotlinConvert(c, 'value.value', h.direction, helpers)})`)
        })
        body.push('}')
        break
      }
    }
    const [first, ...rest] = body
    out.push(`private fun ${h.name}(value: ${from}${mark}): ${to}${mark} = ${first}`, ...rest.map((l) => `  ${l}`))
  }
  return out
}
