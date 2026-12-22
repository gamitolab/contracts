import { describe, expect, test } from 'bun:test'
import { DIAGNOSTICS, type DiagnosticCode } from '../../src/generator/diagnostics'
import { codes, read } from './helpers'

/**
 * One fixture per refusal. `line` is the line in the fixture file; the header import is line 1, so the first line
 * of `body` is line 2. Each case expects exactly one diagnostic unless `all` lists several.
 */
interface Case {
  name: string
  body: string
  code: DiagnosticCode
  line: number
  contract?: string
  member?: string
  /** Other files the fixture imports. */
  extra?: { path: string; text: string }[]
  /** Text that the message must contain (what to write instead). */
  says?: string
}

const cases: Case[] = [
  // Rule 1: one declaration per name per module; no generic alias other than Value<T>.
  {
    name: 'rule 1: two structs with one name and different shapes in two files',
    body: 'export type Item = { id: string }\nexport interface A extends Contract { a(i: Item): void }\n',
    extra: [
      {
        path: '/virtual/b.contract.ts',
        text: "import type { Contract } from '@gamitolab/contracts'\nexport type Item = { id: number }\nexport interface B extends Contract { b(i: Item): void }\n",
      },
    ],
    code: 'TYPE_NAME_CONFLICT',
    line: 2,
    says: 'rename one',
  },
  {
    name: 'rule 1: two type names that differ only by case',
    body: "export type item = { id: string }\nexport type Item = { id: string }\nexport interface A extends Contract { a(i: item): void; b(i: Item): void }\n",
    code: 'TYPE_NAME_CONFLICT',
    line: 3,
  },
  {
    name: 'rule 1: a struct that takes the name of a contract',
    body: 'export interface A extends Contract { a(i: B): void }\nexport type B = { id: string }\n',
    extra: [
      {
        path: '/virtual/b.contract.ts',
        text: "import type { Contract } from '@gamitolab/contracts'\nexport interface B extends Contract { c(): void }\n",
      },
    ],
    code: 'TYPE_NAME_CONFLICT',
    line: 3,
  },
  {
    name: 'rule 1: a generic alias other than Value<T>',
    body: "export type Box<T> = { item: T }\nexport interface A extends Contract { a(): Box<string> }\n",
    code: 'GENERIC_TYPE',
    line: 3,
    contract: 'A',
    member: 'a',
    says: 'Value<T>',
  },
  {
    name: 'rule 1: a local Value<T> that is not the vocabulary one',
    body: 'export interface Z extends Contract { z(): void }\n',
    extra: [
      {
        path: '/virtual/local.contract.ts',
        text: "import type { Contract } from '@gamitolab/contracts'\ntype Value<T> = { v: T }\nexport interface A extends Contract { a: Value<string> }\n",
      },
    ],
    code: 'GENERIC_TYPE',
    line: 3,
    contract: 'A',
    member: 'a',
  },
  {
    name: 'rule 1: a generic method',
    body: 'export interface A extends Contract { a<T>(x: string): string }\n',
    code: 'GENERIC_TYPE',
    line: 2,
    contract: 'A',
    member: 'a',
  },
  {
    name: 'rule 1: a generic contract',
    body: 'export interface A<T> extends Contract { a(): string }\n',
    code: 'GENERIC_TYPE',
    line: 2,
    contract: 'A',
  },
  // Rule 2: names generated for a value.
  {
    name: 'rule 2: a member that collides with the getter of a value',
    body: 'export interface A extends Contract {\n  session: Value<string>\n  getSession(): string\n}\n',
    code: 'VALUE_NAME_COLLISION',
    line: 4,
    contract: 'A',
    member: 'getSession',
    says: 'session',
  },
  {
    name: 'rule 2: a member that collides with the listener of a value',
    body: 'export interface A extends Contract {\n  addOnSessionChangedListener(): void\n  session: Value<string>\n}\n',
    code: 'VALUE_NAME_COLLISION',
    line: 3,
    contract: 'A',
    member: 'addOnSessionChangedListener',
  },
  // Rule 3: optional only.
  {
    name: 'rule 3: null as a type',
    body: 'export interface A extends Contract { a(): string | null }\n',
    code: 'NULL_TYPE',
    line: 2,
    contract: 'A',
    member: 'a',
    says: 'undefined',
  },
  {
    name: 'rule 3: null in a struct field',
    body: 'export type S = { a: string | null }\nexport interface A extends Contract { a(s: S): void }\n',
    code: 'NULL_TYPE',
    line: 2,
  },
  // Rule 4: number against 64-bit.
  {
    name: 'rule 4: a bare bigint',
    body: 'export interface A extends Contract { a(n: bigint): void }\n',
    code: 'BARE_BIGINT',
    line: 2,
    contract: 'A',
    member: 'a',
    says: 'Int64',
  },
  {
    name: 'rule 4: a named number-literal union',
    body: 'export type Level = 1 | 2\nexport interface A extends Contract { a(l: Level): void }\n',
    code: 'NUMBER_LITERAL_UNION',
    line: 2,
    says: 'enum',
  },
  {
    name: 'rule 4: an inline number-literal union',
    body: 'export interface A extends Contract { a(l: 1 | 2): void }\n',
    code: 'NUMBER_LITERAL_UNION',
    line: 2,
    contract: 'A',
    member: 'a',
  },
  // Rule 5: Error as a value.
  {
    name: 'rule 5: Error as a value type',
    body: 'export interface A extends Contract { a(): Promise<Error> }\n',
    code: 'ERROR_TYPE',
    line: 2,
    contract: 'A',
    member: 'a',
    says: 'reject',
  },
  // Rule 6: unions of structs.
  {
    name: 'rule 6: a union of structs without a tag',
    body: 'export type Card = { last4: string }\nexport type Cash = { amount: number }\nexport type Payment = Card | Cash\nexport interface A extends Contract { a(p: Payment): void }\n',
    code: 'UNION_OF_STRUCTS',
    line: 4,
  },
  {
    name: 'rule 6: a union of one struct and a primitive (v1: refused too)',
    body: 'export type Card = { last4: string }\nexport type Payment = Card | string\nexport interface A extends Contract { a(p: Payment): void }\n',
    code: 'UNION_OF_STRUCTS',
    line: 3,
  },
  // Rule 7: inline unions.
  {
    name: 'rule 7: an inline string union as a result',
    body: "export interface A extends Contract { status(): 'paid' | 'cancelled' }\n",
    code: 'INLINE_UNION',
    line: 2,
    contract: 'A',
    member: 'status',
    says: 'named type',
  },
  {
    name: 'rule 7: an inline string union in a struct field',
    body: "export type Outcome = { status: 'paid' | 'cancelled' }\nexport interface A extends Contract { a(): Outcome }\n",
    code: 'INLINE_UNION',
    line: 2,
  },
  {
    name: 'rule 7: an inline union of primitives in an optional parameter',
    body: 'export interface A extends Contract { a(x?: string | number): void }\n',
    code: 'INLINE_UNION',
    line: 2,
    contract: 'A',
    member: 'a',
  },
  // Rule 8: tuples.
  {
    name: 'rule 8: a tuple',
    body: 'export interface A extends Contract { pair(): [number, string] }\n',
    code: 'TUPLE',
    line: 2,
    contract: 'A',
    member: 'pair',
    says: 'struct',
  },
  // Rule 9: reserved and keyword names, members, parameters and struct fields.
  { name: 'rule 9: a member named like a C++ keyword', body: 'export interface A extends Contract { unsigned(n: number): number }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'unsigned', says: 'C++' },
  { name: 'rule 9: a member named delete (C++)', body: 'export interface A extends Contract { delete(): void }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'delete' },
  { name: 'rule 9: a member named like a Kotlin keyword', body: 'export interface A extends Contract { val(): number }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'val', says: 'Kotlin' },
  { name: 'rule 9: a member named like a Swift keyword', body: 'export interface A extends Contract { func(): void }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'func', says: 'Swift' },
  { name: 'rule 9: a parameter named like a variable of the C++ Swift writes for Nitro', body: 'export interface A extends Contract { send(result: string): void }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'send', says: 'Nitro' },
  { name: 'rule 9: a field named like one', body: 'export type B = { storage: string }\nexport interface A extends Contract { b(): B }\n', code: 'RESERVED_NAME', line: 2, says: 'Nitro' },
  { name: 'rule 9: a value named like a keyword', body: 'export interface A extends Contract { object: Value<string> }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'object' },
  { name: 'rule 9: a parameter named like a keyword', body: 'export interface A extends Contract { a(val: string): void }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'a', says: 'parameter' },
  { name: 'rule 9: a struct field named like a keyword', body: 'export type S = { in: string }\nexport interface A extends Contract { a(s: S): void }\n', code: 'RESERVED_NAME', line: 2, says: 'field' },
  { name: 'rule 9: members of every hybrid object: equals', body: 'export interface A extends Contract { equals(o: string): boolean }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'equals', says: 'Nitro' },
  { name: 'rule 9: members of every hybrid object: dispose', body: 'export interface A extends Contract { dispose(): void }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'dispose' },
  { name: 'rule 9: members of every hybrid object: toString', body: 'export interface A extends Contract { toString(): string }\n', code: 'RESERVED_NAME', line: 2, contract: 'A', member: 'toString' },
  // Rule 10: callbacks.
  {
    name: 'rule 10: a callback parameter',
    body: 'export interface A extends Contract { withValue(cb: (n: number) => void): void }\n',
    code: 'CALLBACK',
    line: 2,
    contract: 'A',
    member: 'withValue',
    says: 'Promise',
  },
  {
    name: 'rule 10: a function-typed struct field',
    body: 'export type S = { onDone: () => void }\nexport interface A extends Contract { a(s: S): void }\n',
    code: 'CALLBACK',
    line: 2,
  },
  // Rule 11: contract names.
  {
    name: 'rule 11: two contracts with the same name in two files',
    body: 'export interface Shop extends Contract { a(): void }\n',
    extra: [{ path: '/virtual/b.contract.ts', text: "import type { Contract } from '@gamitolab/contracts'\nexport interface Shop extends Contract { b(): void }\n" }],
    code: 'CONTRACT_NAME_CONFLICT',
    line: 2,
    contract: 'Shop',
  },
  {
    name: 'rule 11: two contracts whose names differ only by case',
    body: 'export interface Shop extends Contract { a(): void }\nexport interface SHOP extends Contract { b(): void }\n',
    code: 'CONTRACT_NAME_CONFLICT',
    line: 3,
    contract: 'SHOP',
  },
  {
    name: 'rule 11: a contract named like a generated class',
    body: 'export interface Registration extends Contract { a(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    contract: 'Registration',
  },
  {
    name: 'rule 11: a contract named like the provider struct of another contract',
    body: 'export interface Shop extends Contract { a(): void }\nexport interface ShopProvider extends Contract { b(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 3,
    contract: 'ShopProvider',
  },
  {
    name: 'rule 11: a struct named like a generated class',
    body: 'export type ValueSubscription = { id: string }\nexport interface A extends Contract { a(): ValueSubscription }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
  },
  // Names the emitters derive.
  {
    name: 'rule 11: a struct named like the consumer type of a contract',
    body: 'export type ShopConsumer = { id: string }\nexport interface Shop extends Contract { a(c: ShopConsumer): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'ShopConsumer',
  },
  {
    name: 'rule 11: a struct named like the hybrid class nitrogen generates for a contract',
    body: 'export type HybridShopSpec = { id: string }\nexport interface Shop extends Contract { a(c: HybridShopSpec): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
  },
  {
    name: 'rule 11: a contract named like a fixed runtime type',
    body: 'export interface ContractCall extends Contract { a(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    contract: 'ContractCall',
  },
  // The native error names are reserved like the fixed runtime types.
  {
    name: 'rule 11: a contract named like the native error type',
    body: 'export interface ContractException extends Contract { a(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    contract: 'ContractException',
  },
  {
    name: 'rule 11: a struct named like the Kotlin failure reason type',
    body: 'export type ContractFailureReason = { id: string }\nexport interface A extends Contract { a(): ContractFailureReason }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
  },
  // The generated argument, result and value structs, reserved for every member.
  {
    name: 'rule 1: a struct named like the argument struct of a member',
    body: 'export type ShopShowOrderArguments = { id: string }\nexport interface Shop extends Contract { showOrder(a: ShopShowOrderArguments, b: string): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'ShopShowOrderArguments',
  },
  {
    name: 'rule 1: a struct named, ignoring case, like the result struct of a member',
    body: 'export type SHOPPickResult = { id: string }\nexport interface Shop extends Contract { pick(): SHOPPickResult }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'ShopPickResult',
  },
  {
    name: 'rule 1: a struct named like the value struct of a value member',
    body: 'export type ShopShelfValue = { id: string }\nexport interface Shop extends Contract { shelf: Value<ShopShelfValue> }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'ShopShelfValue',
  },
  {
    name: 'rule 11: two members whose argument structs take one name',
    body: 'export interface Shop extends Contract { showOrder(): void }\nexport interface ShopShow extends Contract { order(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 3,
    contract: 'ShopShow',
    member: 'order',
    says: 'ShopShowOrderArguments',
  },
  {
    name: 'rule 11: a member whose result struct takes the hybrid class name of another contract',
    body: 'export interface Hybrid extends Contract { x(): string }\nexport interface XResult extends Contract { y(): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    contract: 'Hybrid',
    member: 'x',
    says: 'HybridXResult',
  },
  {
    name: 'rule 11: a struct named like the JNI class of an argument struct',
    body: 'export type JShopShowOrderArguments = { id: string }\nexport interface Shop extends Contract { showOrder(a: JShopShowOrderArguments): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'JNI',
  },
  // The file-name backstop: a predicted nitrogen file name over 230 bytes (255 minus a 25-byte margin). `Hybrid<C>Spec_cxx-Swift.hpp`
  // is the contract name plus 24 bytes: a 207-character contract name gives 231 bytes (refused), 206 gives 230.
  {
    name: 'a contract whose name makes a nitrogen file name of 231 bytes',
    body: `export interface ${'C'.repeat(207)} extends Contract { a(): void }\n`,
    code: 'FILE_NAME_TOO_LONG',
    line: 2,
    contract: 'C'.repeat(207),
    says: 'shorten the contract name',
  },
  {
    name: 'rule 11: a struct with a name nitrogen uses for its helper types',
    body: 'export type Variant_A = { id: string }\nexport interface A extends Contract { a(v: Variant_A): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 2,
    says: 'Variant_',
  },
  {
    name: 'rule 11: a struct named like the JNI class of another type',
    body: 'export type Order = { id: string }\nexport type JOrder = { id: number }\nexport interface A extends Contract { a(o: Order, j: JOrder): void }\n',
    code: 'GENERATED_NAME_CONFLICT',
    line: 3,
    says: 'JOrder',
  },
  { name: 'a struct named like a Swift platform type', body: 'export type Data = { id: string }\nexport interface A extends Contract { a(d: Data): void }\n', code: 'PLATFORM_TYPE_NAME', line: 2, says: 'Swift' },
  { name: 'a struct named like a Kotlin platform type, ignoring case', body: 'export type list = { id: string }\nexport interface A extends Contract { a(l: list): void }\n', code: 'PLATFORM_TYPE_NAME', line: 2, says: 'Kotlin' },
  { name: 'a contract named like a platform type', body: 'export interface Result extends Contract { a(): void }\n', code: 'PLATFORM_TYPE_NAME', line: 2, contract: 'Result' },
  { name: 'string enum values that differ only by case', body: "export type S = 'Paid' | 'paid'\nexport interface A extends Contract { a(s: S): void }\n", code: 'ENUM_CASE_COLLISION', line: 2, says: 'PAID' },
  { name: 'string enum values that give the same case name', body: "export type S = 'in-store' | 'in store'\nexport interface A extends Contract { a(s: S): void }\n", code: 'ENUM_CASE_COLLISION', line: 2, says: 'IN_STORE' },
  { name: 'numeric enum members that differ only by case', body: 'export enum L { Low = 0, LOW = 1 }\nexport interface A extends Contract { a(l: L): void }\n', code: 'ENUM_CASE_COLLISION', line: 2 },
  { name: 'a string enum value with no letter or digit', body: "export type S = '!' | 'ok'\nexport interface A extends Contract { a(s: S): void }\n", code: 'ENUM_CASE_NAME', line: 2 },
  { name: 'a string enum value that names the Swift self', body: "export type S = 'self' | 'other'\nexport interface A extends Contract { a(s: S): void }\n", code: 'ENUM_CASE_NAME', line: 2, says: 'self' },
  { name: 'a numeric enum member that names a Swift initializer', body: 'export enum L { init = 0, done = 1 }\nexport interface A extends Contract { a(l: L): void }\n', code: 'ENUM_CASE_NAME', line: 2, says: 'init' },
  // Control characters in a string-literal value; nitrogen and Swift string literals reject them.
  { name: 'a line break in a string enum value', body: "export type Mode = 'a' | 'e\\nf'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_VALUE_CHARACTER', line: 2, says: 'Mode' },
  { name: 'a NUL in a string enum value', body: "export type Mode = 'a\\u0000' | 'b'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_VALUE_CHARACTER', line: 2, says: '"a\\u0000"' },
  { name: 'DEL in a string enum value', body: "export type Mode = 'a\\u007f' | 'b'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_VALUE_CHARACTER', line: 2, says: 'U+007F' },
  { name: 'a line separator in a string enum value', body: "export type Mode = 'a\\u2028b' | 'b'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_VALUE_CHARACTER', line: 2, says: 'U+2028' },
  { name: 'a paragraph separator in a string enum value used by a struct field', body: "export type Mode = 'a\\u2029' | 'b'\nexport type S = { m: Mode }\nexport interface A extends Contract { a(s: S): void }\n", code: 'ENUM_VALUE_CHARACTER', line: 2, says: 'U+2029' },
  // Values whose Kotlin entries differ but whose Swift cases are equal (nitrogen writes `case caf` twice).
  { name: 'a non-ASCII value and its ASCII stem give one Swift case', body: "export type Mode = 'café' | 'caf'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_CASE_COLLISION', line: 2, says: 'Swift case caf' },
  { name: 'a trailing underscore gives the same Swift case', body: "export type Mode = 'ab_' | 'ab'\nexport interface A extends Contract { a(m: Mode): void }\n", code: 'ENUM_CASE_COLLISION', line: 2, says: 'Swift case ab' },
  // Rejected by nitrogen.
  { name: 'a literal-tagged struct (single string literal)', body: "export type Card = { kind: 'card'; last4: string }\nexport interface A extends Contract { a(c: Card): void }\n", code: 'LITERAL_TYPE', line: 2 },
  { name: 'a single string literal result', body: "export interface A extends Contract { only(): 'only' }\n", code: 'LITERAL_TYPE', line: 2, contract: 'A', member: 'only' },
  { name: 'an anonymous object', body: 'export interface A extends Contract { point(): { x: number; y: number } }\n', code: 'ANONYMOUS_OBJECT', line: 2, contract: 'A', member: 'point', says: 'named' },
  { name: 'a union of anonymous objects', body: 'export type R = { ok: boolean; value: string } | { ok: boolean; error: string }\nexport interface A extends Contract { a(): R }\n', code: 'ANONYMOUS_OBJECT', line: 2 },
  { name: 'an empty struct', body: 'export type Nothing = {}\nexport interface A extends Contract { a(n: Nothing): void }\n', code: 'EMPTY_STRUCT', line: 2 },
  { name: 'a recursive struct', body: 'export type Tree = { id: string; children: Tree[] }\nexport interface A extends Contract { tree(): Tree }\n', code: 'RECURSIVE_TYPE', line: 2, says: 'parentId' },
  { name: 'a mutually recursive pair', body: 'export type P = { q: Q }\nexport type Q = { p?: P }\nexport interface A extends Contract { a(): P }\n', code: 'RECURSIVE_TYPE', line: 2 },
  { name: 'a record with number keys', body: 'export interface A extends Contract { byIndex(): Record<number, string> }\n', code: 'RECORD_KEY', line: 2, contract: 'A', member: 'byIndex' },
  { name: 'Date', body: 'export interface A extends Contract { createdAt(): Date }\n', code: 'DATE_TYPE', line: 2, contract: 'A', member: 'createdAt', says: 'epoch' },
  { name: 'Map', body: 'export interface A extends Contract { lookup(): Map<string, number> }\n', code: 'MAP_SET_TYPE', line: 2, contract: 'A', member: 'lookup' },
  { name: 'Set', body: 'export interface A extends Contract { tags(): Set<string> }\n', code: 'MAP_SET_TYPE', line: 2, contract: 'A', member: 'tags' },
  { name: 'any', body: 'export interface A extends Contract { a(): any }\n', code: 'ANY_UNKNOWN', line: 2, contract: 'A', member: 'a' },
  { name: 'unknown', body: 'export interface A extends Contract { a(v: unknown): void }\n', code: 'ANY_UNKNOWN', line: 2, contract: 'A', member: 'a' },
  { name: 'overloads', body: 'export interface A extends Contract {\n  find(key: string): string\n  find(key: string, fallback: string): string\n}\n', code: 'DUPLICATE_MEMBER', line: 4, contract: 'A', member: 'find', says: 'distinct' },
  { name: 'a rest parameter', body: 'export interface A extends Contract { join(...parts: string[]): string }\n', code: 'REST_PARAMETER', line: 2, contract: 'A', member: 'join', says: 'array' },
  { name: 'a non-ASCII member name', body: 'export interface A extends Contract { café(): void }\n', code: 'NON_ASCII_NAME', line: 2, contract: 'A', member: 'café' },
  { name: 'a parameter named like a JS reserved word is a syntax error', body: 'export interface A extends Contract { a(default: string): void }\n', code: 'SYNTAX_ERROR', line: 2 },
  // The contract language itself.
  { name: 'rule 2: two values that generate the same names', body: 'export interface A extends Contract {\n  session: Value<string>\n  Session: Value<number>\n}\n', code: 'VALUE_NAME_COLLISION', line: 4, contract: 'A', member: 'Session', says: 'getSession' },
  { name: 'a contract file without a contract (no vocabulary import)', body: 'export interface A { a(): void }\n', code: 'NO_CONTRACT', line: 1, says: '@gamitolab/contracts' },
  { name: 'a contract that extends a namespace-imported Contract', body: "import type * as c from '@gamitolab/contracts'\nexport interface A extends c.Contract { a(): void }\n", code: 'VOCABULARY_IMPORT', line: 3, says: 'import type { Contract }' },
  { name: 'a required parameter after an optional one', body: 'export interface A extends Contract { f(x?: string, y: number): void }\n', code: 'TYPESCRIPT_ERROR', line: 2 },
  { name: 'a duplicate parameter name', body: 'export interface A extends Contract { f(p: string, p: string): void }\n', code: 'TYPESCRIPT_ERROR', line: 2 },
  { name: 'a duplicate struct field', body: 'export type S = { a: string; a: number }\nexport interface A extends Contract { f(s: S): void }\n', code: 'TYPESCRIPT_ERROR', line: 2 },
  {
    name: 'a contract that extends a Contract not imported from the vocabulary',
    body: "import type { Contract as Base } from './contract'\nexport interface A extends Base { a(): void }\n",
    extra: [{ path: '/virtual/contract.ts', text: 'export interface Contract {}\n' }],
    code: 'VOCABULARY_IMPORT',
    line: 3,
    says: '@gamitolab/contracts',
  },
  { name: 'a contract that extends more than Contract', body: 'interface Base { x(): void }\nexport interface A extends Contract, Base { a(): void }\n', code: 'CONTRACT_EXTENDS', line: 3, contract: 'A' },
  { name: 'an empty contract', body: 'export interface A extends Contract {}\n', code: 'EMPTY_CONTRACT', line: 2, contract: 'A' },
  { name: 'an optional member', body: 'export interface A extends Contract { a?(): void }\n', code: 'OPTIONAL_MEMBER', line: 2, contract: 'A', member: 'a' },
  { name: 'a property that is not a Value', body: 'export interface A extends Contract { name: string }\n', code: 'PROPERTY_NOT_VALUE', line: 2, contract: 'A', member: 'name', says: 'Value<' },
  { name: 'a function-typed property', body: 'export interface A extends Contract { a: () => void }\n', code: 'PROPERTY_NOT_VALUE', line: 2, contract: 'A', member: 'a', says: 'method' },
  { name: 'an index signature in a contract', body: 'export interface A extends Contract { [key: string]: Value<string> }\n', code: 'UNSUPPORTED_MEMBER', line: 2, contract: 'A' },
  { name: 'Value<T> as a parameter', body: 'export interface A extends Contract { a(v: Value<string>): void }\n', code: 'VALUE_POSITION', line: 2, contract: 'A', member: 'a' },
  { name: 'Promise<T> as a parameter', body: 'export interface A extends Contract { a(p: Promise<string>): void }\n', code: 'PROMISE_POSITION', line: 2, contract: 'A', member: 'a' },
  { name: 'Promise<Promise<T>>', body: 'export interface A extends Contract { a(): Promise<Promise<string>> }\n', code: 'PROMISE_POSITION', line: 2, contract: 'A', member: 'a' },
  { name: 'void as a parameter type', body: 'export interface A extends Contract { a(v: void): void }\n', code: 'VOID_POSITION', line: 2, contract: 'A', member: 'a' },
  { name: 'an optional array element', body: 'export interface A extends Contract { a(): (string | undefined)[] }\n', code: 'OPTIONAL_POSITION', line: 2, contract: 'A', member: 'a' },
  { name: 'a named alias that is optional', body: 'export type Maybe = string | undefined\nexport interface A extends Contract { a(): Maybe }\n', code: 'OPTIONAL_POSITION', line: 2 },
  { name: 'a struct with a method', body: 'export interface S { id: string; run(): void }\nexport interface A extends Contract { a(s: S): void }\n', code: 'STRUCT_SHAPE', line: 2 },
  { name: 'a struct that extends another', body: 'export interface Base { id: string }\nexport interface S extends Base { name: string }\nexport interface A extends Contract { a(s: S): void }\n', code: 'STRUCT_SHAPE', line: 3 },
  { name: 'a string enum declared with enum', body: "export enum Color { Red = 'red', Blue = 'blue' }\nexport interface A extends Contract { a(c: Color): void }\n", code: 'ENUM_SHAPE', line: 2, says: "'red' | 'blue'" },
  { name: 'a numeric enum with one member', body: 'export enum One { Only }\nexport interface A extends Contract { a(o: One): void }\n', code: 'ENUM_SHAPE', line: 2 },
  { name: 'a const enum', body: 'export const enum E { A, B }\nexport interface A extends Contract { a(e: E): void }\n', code: 'ENUM_SHAPE', line: 2 },
  { name: 'a named union with a duplicate bigint case', body: 'export type N = Int64 | UInt64\nexport interface A extends Contract { a(n: N): void }\n', code: 'UNION_CASE', line: 2 },
  { name: 'a named union with an array case', body: 'export type N = string | string[]\nexport interface A extends Contract { a(n: N): void }\n', code: 'UNION_CASE', line: 2 },
  { name: 'an alias of a primitive', body: 'export type Id = string\nexport interface A extends Contract { a(id: Id): void }\n', code: 'ALIAS_NOT_SUPPORTED', line: 2, says: 'string' },
  { name: 'Array<T> instead of T[]', body: 'export interface A extends Contract { a(): Array<string> }\n', code: 'UNSUPPORTED_TYPE', line: 2, contract: 'A', member: 'a', says: 'string[]' },
  { name: 'an intersection', body: 'export type S = { a: string }\nexport type T = { b: string }\nexport interface A extends Contract { a(x: S & T): void }\n', code: 'UNSUPPORTED_TYPE', line: 4, contract: 'A', member: 'a' },
  { name: 'a type name that resolves to nothing', body: 'export interface A extends Contract { a(): Missing }\n', code: 'UNKNOWN_TYPE', line: 2, contract: 'A', member: 'a' },
  { name: 'a contract used as a type', body: 'export interface B extends Contract { b(): void }\nexport interface A extends Contract { a(): B }\n', code: 'UNSUPPORTED_TYPE', line: 3, contract: 'A', member: 'a' },
  { name: 'a parameter without a type', body: 'export interface A extends Contract { a(x): void }\n', code: 'MISSING_TYPE', line: 2, contract: 'A', member: 'a' },
  { name: 'a member with a quoted name', body: "export interface A extends Contract { 'open-door'(): void }\n", code: 'INVALID_NAME', line: 2, contract: 'A' },
]

describe('refusals: each gives one typed diagnostic with code, location, contract and member', () => {
  for (const c of cases) {
    test(`${c.name} -> ${c.code}`, () => {
      const result = read(c.body, c.extra)
      const found = result.diagnostics.filter((d) => d.file === '/virtual/fixture.contract.ts' || c.extra?.some((e) => e.path === d.file))
      expect(found.map((d) => d.code)).toEqual([c.code])
      const d = found[0]!
      expect(d.line).toBe(c.line)
      expect(d.column).toBeGreaterThan(0)
      if (c.contract !== undefined) expect(d.contract).toBe(c.contract)
      if (c.member !== undefined) expect(d.member).toBe(c.member)
      if (c.says !== undefined) expect(d.message).toContain(c.says)
      // A contract with a diagnostic never reaches the model.
      if (c.contract !== undefined) expect(result.model.contracts.map((x) => x.name)).not.toContain(c.contract)
    })
  }
})

test('the file-name boundary: a contract name that makes a nitrogen file name of exactly 230 bytes is accepted', () => {
  const result = read(`export interface ${'C'.repeat(206)} extends Contract { a(): void }\n`)
  expect(result.diagnostics).toEqual([])
  expect(result.model.contracts.map((c) => c.name.length)).toEqual([206])
})

test('the refusal table covers every numbered rule that concerns contract input', () => {
  const rules = new Set(cases.flatMap((c) => c.name.match(/^rule (\d+): /)?.[1] ?? []).map(Number))
  expect([...rules].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})

test('every diagnostic code is exercised by the table', () => {
  // What one line of Nitro cannot build is refused after reading (`limits037.test.ts`).
  const used = new Set<string>([...cases.map((c) => c.code), 'NITRO_LIMIT'])
  expect(Object.keys(DIAGNOSTICS).filter((code) => !used.has(code))).toEqual([])
  expect(codes('export interface A extends Contract { a(): bigint }\n')[0]?.code).toBe('BARE_BIGINT')
})
