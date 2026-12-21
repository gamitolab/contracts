/**
 * The model the reader produces: plain, serialisable data (JSON round-trips it). The emitters consume it.
 * Source locations are kept for messages and are not part of the canonical form.
 */

export interface SourceLocation {
  /** The path as the caller passed it for an input file; absolute for a file reached through an import. */
  file: string
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
}

/** `number` is a double; `int64` and `uint64` come from the vocabulary's `Int64` and `UInt64`. */
export type PrimitiveKind = 'string' | 'number' | 'boolean' | 'int64' | 'uint64' | 'arrayBuffer'

export type TypeRef =
  | { kind: PrimitiveKind }
  | { kind: 'optional'; type: TypeRef }
  | { kind: 'array'; element: TypeRef }
  | { kind: 'record'; value: TypeRef }
  | { kind: 'named'; name: string }

/** The result of a Promise call: a type, or `void` for `Promise<void>`. */
export type PromiseResult = TypeRef | { kind: 'void' }

export interface Parameter {
  name: string
  /** `{ kind: 'optional' }` when the parameter is `a?: T` or `a: T | undefined`. */
  type: TypeRef
  /** True for `a?: T`, false for `a: T | undefined`; both are optional, the JS signatures differ. */
  questionToken: boolean
  location: SourceLocation
}

interface MemberBase {
  name: string
  location: SourceLocation
}

export interface SyncCall extends MemberBase {
  kind: 'syncCall'
  parameters: Parameter[]
  result: TypeRef
}

export interface PromiseCall extends MemberBase {
  kind: 'promiseCall'
  parameters: Parameter[]
  result: PromiseResult
}

export interface VoidCall extends MemberBase {
  kind: 'voidCall'
  parameters: Parameter[]
}

/** `name: Value<T>`; `Value<T | undefined>` gives an optional `type`. */
export interface ValueMember extends MemberBase {
  kind: 'value'
  type: TypeRef
}

export type Member = SyncCall | PromiseCall | VoidCall | ValueMember

export interface Field {
  name: string
  type: TypeRef
  questionToken: boolean
  location: SourceLocation
}

export interface StructType {
  kind: 'struct'
  name: string
  fields: Field[]
  location: SourceLocation
}

/** A named union of at least two string literals, values in declaration order. */
export interface StringEnumType {
  kind: 'stringEnum'
  name: string
  values: string[]
  location: SourceLocation
}

/** A TypeScript numeric `enum`, members in declaration order with their resolved values. */
export interface NumericEnumType {
  kind: 'numericEnum'
  name: string
  members: { name: string; value: number }[]
  location: SourceLocation
}

/** A named union of primitive types (a Nitro variant), cases in declaration order. */
export interface UnionType {
  kind: 'union'
  name: string
  cases: TypeRef[]
  location: SourceLocation
}

export type NamedType = StructType | StringEnumType | NumericEnumType | UnionType

export interface ContractModel {
  name: string
  location: SourceLocation
  members: Member[]
  /** Every named type the contract reaches, directly or through other named types, in order of first use. */
  types: NamedType[]
}

export interface ContractModule {
  contracts: ContractModel[]
  /** Every named type reached by a contract of `contracts`, once per name, in order of first use. */
  types: NamedType[]
}
