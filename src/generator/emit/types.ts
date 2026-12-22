/**
 * How each type of the model is written in the Nitro spec, in Swift and in Kotlin (app-facing and wire), and how a
 * value converts between the app-facing type and nitrogen's wire type. The translation table of the report is this
 * file.
 */
import type { NamedType, PrimitiveKind, TypeRef } from '../model'
import { enumEntryName, KOTLIN, SPEC, SWIFT } from './names'
import type { NitroLine } from './nitro'

/** The named types of a module, by name, as the line of Nitro it is written for sees them (1.0 when it says none). */
export type Types = ReadonlyMap<string, NamedType> & { readonly line?: NitroLine }

export function typeIndex(types: readonly NamedType[], line: NitroLine = '1.0'): Types {
  return Object.assign(new Map(types.map((t) => [t.name, t])), { line })
}

function named(types: Types, name: string): NamedType {
  const type = types.get(name)
  if (type === undefined) throw new Error(`internal: the model has no type "${name}"`)
  return type
}

/**
 * Where a type appears. Nitrogen loses the alias of an optional named union in these positions and writes its own
 * `Variant_<cases>` name instead (observed with nitrogen 1.0.0-alpha.nightly.137, pinned by test/emit/nitrogen.test.ts): a method
 * parameter or struct field written `x?: U`, a Promise result, the parameter of a callback and the result of a
 * callback. A method result and a parameter written `x: U | undefined` keep the alias. Nitro 0.37 loses it everywhere.
 */
export type Position = 'param' | 'questionParam' | 'field' | 'questionField' | 'result' | 'promiseResult' | 'callbackParam' | 'callbackResult' | 'inner'

const LOSES_UNION_ALIAS: ReadonlySet<Position> = new Set(['questionParam', 'questionField', 'promiseResult', 'callbackParam', 'callbackResult'])

/** Whether nitrogen drops the alias of an optional named union in `position` (see `Position`). */
export const losesUnionAlias = (position: Position) => LOSES_UNION_ALIAS.has(position)

/** The position of a method parameter or struct field, by how it is written. */
export const paramPosition = (p: { questionToken: boolean }): Position => (p.questionToken ? 'questionParam' : 'param')
export const fieldPosition = (f: { questionToken: boolean }): Position => (f.questionToken ? 'questionField' : 'field')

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

export function specType(t: TypeRef): string {
  switch (t.kind) {
    case 'optional':
      return `${specType(t.type)} | undefined`
    case 'array':
      return `${specType(t.element)}[]`
    case 'record':
      return `Record<string, ${specType(t.value)}>`
    case 'named':
      return t.name
    default:
      return SPEC_PRIMITIVE[t.kind]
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

/** nitrogen's name for an anonymous variant: `Variant_` + the case types in the target language. */
function variantName(types: Types, name: string, language: 'swift' | 'kotlin'): string {
  const type = named(types, name)
  if (type.kind !== 'union') throw new Error(`internal: "${name}" is not a union`)
  const table = language === 'swift' ? SWIFT_WIRE_PRIMITIVE : KOTLIN_WIRE_PRIMITIVE
  const cases = type.cases.map((c) => {
    if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') {
      throw new Error(`internal: union "${name}" has a non-primitive case`)
    }
    return table[language === 'kotlin' && crossesAsLong(c.kind, types) ? 'int64' : c.kind]
  })
  return `Variant_${cases.join('_')}`.replace(/[^a-zA-Z0-9_]/g, '_')
}

/** True when `t` is `U | undefined` for a named union `U` in a position where nitrogen drops the alias. */
function isLostUnion(t: TypeRef, types: Types, position: Position): t is { kind: 'optional'; type: { kind: 'named'; name: string } } {
  return t.kind === 'optional' && t.type.kind === 'named' && named(types, t.type.name).kind === 'union' && (types.line === '0.37' || LOSES_UNION_ALIAS.has(position))
}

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

/** The Swift type nitrogen generates for `t` in `position`. */
export function swiftWire(t: TypeRef, types: Types, position: Position): string {
  if (isLostUnion(t, types, position)) return `${variantName(types, t.type.name, 'swift')}?`
  switch (t.kind) {
    case 'optional':
      return `${swiftWire(t.type, types, 'inner')}?`
    case 'array':
      return `[${swiftWire(t.element, types, 'inner')}]`
    case 'record':
      return `Dictionary<String, ${swiftWire(t.value, types, 'inner')}>`
    case 'named':
      return t.name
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

/** Nitro 0.37 has no unsigned type in Kotlin: a `UInt64` crosses as the `Long` with the same bits. */
function crossesAsLong(kind: PrimitiveKind, types: Types): boolean {
  return kind === 'uint64' && types.line === '0.37'
}

/** The Kotlin type nitrogen generates for `t` in `position`. */
export function kotlinWire(t: TypeRef, types: Types, position: Position): string {
  if (isLostUnion(t, types, position)) return `${variantName(types, t.type.name, 'kotlin')}?`
  switch (t.kind) {
    case 'optional':
      return `${kotlinWire(t.type, types, 'inner')}?`
    case 'array': {
      const element = t.element
      if (element.kind !== 'optional' && element.kind !== 'array' && element.kind !== 'record' && element.kind !== 'named') {
        const primitive = KOTLIN_PRIMITIVE_ARRAY[crossesAsLong(element.kind, types) ? 'int64' : element.kind]
        if (primitive !== undefined) return primitive
      }
      return `Array<${kotlinWire(element, types, 'inner')}>`
    }
    case 'record':
      return `Map<String, ${kotlinWire(t.value, types, 'inner')}>`
    case 'named':
      return t.name
    default:
      return KOTLIN_WIRE_PRIMITIVE[crossesAsLong(t.kind, types) ? 'int64' : t.kind]
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Conversions between the app-facing type and the wire type

export type Direction = 'toWire' | 'toFacade'

/** A conversion helper an expression needs: one per named type and direction (and variant form for unions). */
export interface Helper {
  name: string
  type: string
  direction: Direction
  /** The helper converts the anonymous variant form of a union (`Variant_...`) instead of the alias. */
  variant: boolean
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

  use(type: string, direction: Direction, variant: boolean): string {
    const base = (this.language === 'swift' ? SWIFT : KOTLIN)[direction](type)
    const name = variant ? `${base}Variant` : base
    if (!this.helpers.has(name)) {
      this.helpers.set(name, { name, type, direction, variant })
      // A struct helper converts its fields: register what they need now, so the set is closed.
      const t = named(this.types, type)
      if (t.kind === 'struct') {
        for (const f of t.fields) {
          if (this.language === 'swift') swiftConvert(f.type, 'x', direction, this, fieldPosition(f))
          else kotlinConvert(f.type, 'x', direction, this, fieldPosition(f))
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
export function swiftConvert(t: TypeRef, expr: string, direction: Direction, helpers: HelperSet, position: Position): string {
  if (!swiftNeedsConversion(t)) return expr
  const tryPrefix = direction === 'toWire' && swiftCanThrow(t, helpers.types) ? 'try ' : ''
  if (isLostUnion(t, helpers.types, position)) {
    const helper = helpers.use(t.type.name, direction, true)
    return `${tryPrefix}${expr}.map { ${tryPrefix}${helper}($0) }`
  }
  switch (t.kind) {
    case 'optional':
      return `${tryPrefix}${expr}.map { ${swiftConvert(t.type, '$0', direction, helpers, 'inner')} }`
    case 'array':
      return `${tryPrefix}${expr}.map { ${swiftConvert(t.element, '$0', direction, helpers, 'inner')} }`
    case 'record':
      return `${tryPrefix}${expr}.mapValues { ${swiftConvert(t.value, '$0', direction, helpers, 'inner')} }`
    case 'named':
      return `${tryPrefix}${helpers.use(t.name, direction, false)}(${expr})`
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
    const wire = h.variant ? variantName(helpers.types, h.type, 'swift') : h.type
    const from = h.direction === 'toWire' ? facade : wire
    const to = h.direction === 'toWire' ? wire : facade
    const throws = h.direction === 'toWire' && swiftCanThrow({ kind: 'named', name: h.type }, helpers.types) ? ' throws' : ''
    let body: string[]
    switch (type.kind) {
      case 'struct': {
        const args = type.fields.map((f) => `${f.name}: ${swiftConvert(f.type, `value.${f.name}`, h.direction, helpers, fieldPosition(f))}`)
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
        body = ['switch value {']
        type.cases.forEach((c, i) => {
          if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
          const facadeCase = SWIFT.unionCase[c.kind]
          const wireCase = SWIFT.variantCases[i]!
          const [fromCase, toCase] = h.direction === 'toWire' ? [facadeCase, wireCase] : [wireCase, facadeCase]
          body.push(`case .${fromCase}(let inner): return .${toCase}(${swiftConvert(c, 'inner', h.direction, helpers, 'inner')})`)
        })
        body.push('}')
        break
      }
    }
    out.push(`fileprivate func ${h.name}(_ value: ${from})${throws} -> ${to} {`, ...body.map((l) => `  ${l}`), '}')
  }
  return out
}

/** Whether `t` needs any conversion in Kotlin (arrays always do: `List` on the app side, arrays on the wire). */
function kotlinNeedsConversion(t: TypeRef, types: Types): boolean {
  switch (t.kind) {
    case 'optional':
      return kotlinNeedsConversion(t.type, types)
    case 'array':
      return true
    case 'record':
      return kotlinNeedsConversion(t.value, types)
    case 'named':
      return true
    default:
      return t.kind === 'arrayBuffer' || crossesAsLong(t.kind, types)
  }
}

const KOTLIN_TO_PRIMITIVE_ARRAY: Partial<Record<PrimitiveKind, string>> = { number: 'toDoubleArray', boolean: 'toBooleanArray', int64: 'toLongArray' }

/** A Kotlin expression that converts `expr` of type `t` in `direction`. */
export function kotlinConvert(t: TypeRef, expr: string, direction: Direction, helpers: HelperSet, position: Position): string {
  if (!kotlinNeedsConversion(t, helpers.types)) return expr
  if (isLostUnion(t, helpers.types, position)) {
    return `${expr}?.let { ${helpers.use(t.type.name, direction, true)}(it) }`
  }
  switch (t.kind) {
    case 'optional':
      return `${expr}?.let { ${kotlinConvert(t.type, 'it', direction, helpers, 'inner')} }`
    case 'array': {
      const element = t.element
      const inner = kotlinConvert(element, 'it', direction, helpers, 'inner')
      if (direction === 'toFacade') return inner === 'it' ? `${expr}.toList()` : `${expr}.map { ${inner} }`
      if (element.kind === 'uint64' && inner !== 'it') return `${expr}.map { ${inner} }.toLongArray()`
      const primitive = element.kind !== 'optional' && element.kind !== 'array' && element.kind !== 'record' && element.kind !== 'named' ? KOTLIN_TO_PRIMITIVE_ARRAY[element.kind] : undefined
      if (primitive !== undefined) return `${expr}.${primitive}()`
      return inner === 'it' ? `${expr}.toTypedArray()` : `${expr}.map { ${inner} }.toTypedArray()`
    }
    case 'record':
      return `${expr}.mapValues { ${kotlinConvert(t.value, 'it.value', direction, helpers, 'inner')} }`
    case 'named':
      return `${helpers.use(t.name, direction, false)}(${expr})`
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
    const wire = h.variant ? variantName(helpers.types, h.type, 'kotlin') : h.type
    const from = h.direction === 'toWire' ? facade : wire
    const to = h.direction === 'toWire' ? wire : facade
    let body: string[]
    switch (type.kind) {
      case 'struct': {
        const args = type.fields.map((f) => kotlinConvert(f.type, `value.${f.name}`, h.direction, helpers, fieldPosition(f)))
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
        body = ['when (value) {']
        type.cases.forEach((c, i) => {
          if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
          const facadeCase = `${facade}.${KOTLIN.unionCase[c.kind]}`
          const wireCase = `${wire}.${KOTLIN.variantCases[i]!}`
          const [fromCase, toCase] = h.direction === 'toWire' ? [facadeCase, wireCase] : [wireCase, facadeCase]
          body.push(`  is ${fromCase} -> ${toCase}(${kotlinConvert(c, 'value.value', h.direction, helpers, 'inner')})`)
        })
        body.push('}')
        break
      }
    }
    const [first, ...rest] = body
    if (rest.length === 0) {
      out.push(`private fun ${h.name}(value: ${from}): ${to} = ${first}`)
    } else {
      out.push(`private fun ${h.name}(value: ${from}): ${to} = ${first}`, ...rest.map((l) => `  ${l}`))
    }
  }
  return out
}
