/**
 * The wire shape: how each React-provided member crosses. nitrogen names a Swift file after the whole type of each
 * stored function, so a direct parameter list makes the name grow with the signature. The rule:
 *
 * - **Argument struct** `<C><Member>Arguments`, taken as the single parameter `args`, when the member has two or
 *   more parameters, or one parameter and the longest file name of the direct shape passes `DIRECT_SHAPE_MAX`.
 *   Members without parameters keep `() => R`.
 * - **Result struct** `<C><Member>Result` with one field `value`, when the result is not void and the longest file
 *   name of the shape chosen so far still passes `DIRECT_SHAPE_MAX`.
 * - **Value struct** `<C><Member>Value` with one field `value`, for a value member whose stored getter or
 *   listener (`(listener: (v: T) => void) => ValueSubscription`) would pass `DIRECT_SHAPE_MAX`: both carry the
 *   struct instead of `T`.
 *
 * The struct names are reserved for every member whether used or not (`memberDerivedNames`). The shape is an
 * emitter choice: it is not in the model, the canonical form or the hash.
 */
import type { ContractModel, Member, StructType } from '../model'
import { byteLength, providedFunctionFiles, providedValueFiles, type ProvidedShape } from './filenames'
import { SPEC } from './names'
import type { Types } from './types'

export type { ProvidedShape } from './filenames'

/** A direct shape whose longest generated file name is at most this many bytes stays direct. */
export const DIRECT_SHAPE_MAX = 160

type CallMember = Exclude<Member, { kind: 'value' }>
export type Shapes = ReadonlyMap<string, ReadonlyMap<string, ProvidedShape>>

const longest = (names: readonly string[]) => Math.max(0, ...names.map(byteLength))

function argumentStruct(contract: string, m: CallMember): StructType {
  return {
    kind: 'struct',
    name: SPEC.argumentStruct(contract, m.name),
    fields: m.parameters.map((p) => ({ name: p.name, type: p.type, questionToken: p.questionToken, location: p.location })),
    location: m.location,
  }
}

function resultStruct(contract: string, m: Exclude<CallMember, { kind: 'voidCall' }>): StructType {
  if (m.result.kind === 'void') throw new Error('internal: a void result has no result struct')
  return { kind: 'struct', name: SPEC.resultStruct(contract, m.name), fields: [{ name: SPEC.resultField, type: m.result, questionToken: false, location: m.location }], location: m.location }
}

function valueStruct(contract: string, m: Extract<Member, { kind: 'value' }>): StructType {
  return { kind: 'struct', name: SPEC.valueStruct(contract, m.name), fields: [{ name: SPEC.resultField, type: m.type, questionToken: false, location: m.location }], location: m.location }
}

/** The shape of one React-provided call member (the rule above). */
export function providedShape(contract: string, m: CallMember, types: Types): ProvidedShape {
  const shape: ProvidedShape = {}
  const direct = () => longest(providedFunctionFiles(m, shape, types))
  if (m.parameters.length >= 2 || (m.parameters.length === 1 && direct() > DIRECT_SHAPE_MAX)) shape.arguments = argumentStruct(contract, m)
  if (m.kind !== 'voidCall' && m.result.kind !== 'void' && direct() > DIRECT_SHAPE_MAX) shape.result = resultStruct(contract, m)
  return shape
}

export function contractShapes(contract: ContractModel, types: Types): Map<string, ProvidedShape> {
  const shapes = new Map<string, ProvidedShape>()
  for (const m of contract.members) {
    if (m.kind !== 'value') shapes.set(m.name, providedShape(contract.name, m, types))
    else if (longest(providedValueFiles(m, {}, types)) > DIRECT_SHAPE_MAX) shapes.set(m.name, { value: valueStruct(contract.name, m) })
    else shapes.set(m.name, {})
  }
  return shapes
}

export function moduleShapes(contracts: readonly ContractModel[], types: Types): Map<string, Map<string, ProvidedShape>> {
  return new Map(contracts.map((c) => [c.name, contractShapes(c, types)]))
}

/** The generated structs of a contract, in member order (arguments before result). */
export function shapeStructs(shapes: ReadonlyMap<string, ProvidedShape>): StructType[] {
  return [...shapes.values()].flatMap((s) => [s.arguments, s.result, s.value].filter((x): x is StructType => x !== undefined))
}

/** `types` plus every generated struct, for the emitters that convert through them. */
export function withShapeStructs(types: Types, shapes: Shapes): Types {
  const all = new Map(types)
  for (const s of shapes.values()) for (const t of shapeStructs(s)) all.set(t.name, t)
  return all
}
