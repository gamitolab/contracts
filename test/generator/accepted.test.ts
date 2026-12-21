import { describe, expect, test } from 'bun:test'
import { readContracts } from '../../src/generator/reader'
import { read } from './helpers'

/** Shapes nitrogen accepts and that build on Android and iOS: the reader admits them. */
describe('accepted shapes', () => {
  test('optional parameter in both spellings, optional result, optional field', () => {
    const { model, diagnostics } = read(
      'export type S = { a?: string; b: number | undefined }\n' +
        'export interface A extends Contract {\n  f(y: number | undefined, x?: string): S | undefined\n}\n',
    )
    expect(diagnostics).toEqual([])
    const f = model.contracts[0]!.members[0]!
    expect(f).toMatchObject({
      kind: 'syncCall',
      parameters: [
        { name: 'y', type: { kind: 'optional', type: { kind: 'number' } }, questionToken: false },
        { name: 'x', type: { kind: 'optional', type: { kind: 'string' } }, questionToken: true },
      ],
      result: { kind: 'optional', type: { kind: 'named', name: 'S' } },
    })
    expect(model.types[0]).toMatchObject({
      fields: [
        { name: 'a', type: { kind: 'optional', type: { kind: 'string' } }, questionToken: true },
        { name: 'b', type: { kind: 'optional', type: { kind: 'number' } }, questionToken: false },
      ],
    })
  })

  test('Value<T | undefined> stays an optional value (rule 2)', () => {
    const { model, diagnostics } = read('export interface A extends Contract { user: Value<string | undefined> }\n')
    expect(diagnostics).toEqual([])
    expect(model.contracts[0]!.members[0]).toMatchObject({ kind: 'value', type: { kind: 'optional', type: { kind: 'string' } } })
  })

  test('Int64, UInt64 and ArrayBuffer, also inside structs, arrays and Promises', () => {
    const { model, diagnostics } = read(
      'export type Blob = { id: Int64; data: ArrayBuffer; sizes: UInt64[] }\n' +
        'export interface A extends Contract {\n  a(n: Int64): UInt64\n  b(): Promise<ArrayBuffer>\n  c(): Blob\n}\n',
    )
    expect(diagnostics).toEqual([])
    expect(model.contracts[0]!.members).toMatchObject([
      { parameters: [{ type: { kind: 'int64' } }], result: { kind: 'uint64' } },
      { kind: 'promiseCall', result: { kind: 'arrayBuffer' } },
      { result: { kind: 'named', name: 'Blob' } },
    ])
    expect(model.types[0]).toMatchObject({
      fields: [{ type: { kind: 'int64' } }, { type: { kind: 'arrayBuffer' } }, { type: { kind: 'array', element: { kind: 'uint64' } } }],
    })
  })

  test('arrays of arrays, arrays of structs, Record<string, T>', () => {
    const { model, diagnostics } = read(
      'export type P = { x: number }\nexport interface A extends Contract {\n  a(): number[][]\n  b(p: P[]): Record<string, P>\n}\n',
    )
    expect(diagnostics).toEqual([])
    expect(model.contracts[0]!.members).toMatchObject([
      { result: { kind: 'array', element: { kind: 'array', element: { kind: 'number' } } } },
      { parameters: [{ type: { kind: 'array', element: { kind: 'named', name: 'P' } } }], result: { kind: 'record', value: { kind: 'named', name: 'P' } } },
    ])
  })

  test('a numeric enum and a named union of primitives', () => {
    const { model, diagnostics } = read(
      'export enum Level { Low, Mid = 5, High }\nexport type Key = string | number\n' +
        'export interface A extends Contract { a(l: Level, k: Key): void }\n',
    )
    expect(diagnostics).toEqual([])
    expect(model.types).toEqual([
      { kind: 'numericEnum', name: 'Level', members: [{ name: 'Low', value: 0 }, { name: 'Mid', value: 5 }, { name: 'High', value: 6 }], location: expect.any(Object) },
      { kind: 'union', name: 'Key', cases: [{ kind: 'string' }, { kind: 'number' }], location: expect.any(Object) },
    ])
  })

  test('enum values that are not identifiers', () => {
    const { model, diagnostics } = read(
      "export type Mode = 'in-store' | 'home delivery' | '3d' | 'class' | 'default'\nexport interface A extends Contract { a(): Mode }\n",
    )
    expect(diagnostics).toEqual([])
    expect(model.types[0]).toMatchObject({ kind: 'stringEnum', values: ['in-store', 'home delivery', '3d', 'class', 'default'] })
  })

  test('a member and a struct field named `name`', () => {
    const { diagnostics } = read('export type S = { name: string }\nexport interface A extends Contract { name(): S }\n')
    expect(diagnostics).toEqual([])
  })

  test('a struct declared as an interface, readonly fields and a readonly value', () => {
    const { model, diagnostics } = read(
      'export interface S { readonly id: string }\nexport interface A extends Contract { readonly v: Value<S> }\n',
    )
    expect(diagnostics).toEqual([])
    expect(model.types[0]).toMatchObject({ kind: 'struct', name: 'S', fields: [{ name: 'id' }] })
  })

  test('one struct shared by two contracts, imported from another file, and the same member name in both', () => {
    const { model, diagnostics } = read(
      "import type { Money } from './money'\nexport interface A extends Contract { translate(m: Money): string }\n",
      [
        { path: '/virtual/money.ts', text: 'export type Money = { cents: number; currency: string }\n' },
        {
          path: '/virtual/b.contract.ts',
          text: "import type { Contract } from '@gamitolab/contracts'\nimport type { Money as Cash } from './money'\nexport interface B extends Contract { translate(m: Cash): string }\n",
        },
      ],
    )
    expect(diagnostics).toEqual([])
    expect(model.contracts.map((c) => c.name)).toEqual(['A', 'B'])
    expect(model.types.map((t) => t.name)).toEqual(['Money'])
    expect(model.types[0]!.location.file).toBe('/virtual/money.ts')
  })

  test('the same struct declared twice with the same shape is one type (rule 1)', () => {
    const { model, diagnostics } = read('export type Item = { id: string }\nexport interface A extends Contract { a(i: Item): void }\n', [
      {
        path: '/virtual/b.contract.ts',
        text: "import type { Contract } from '@gamitolab/contracts'\nexport type Item = { id: string }\nexport interface B extends Contract { b(i: Item): void }\n",
      },
    ])
    expect(diagnostics).toEqual([])
    expect(model.types.map((t) => t.name)).toEqual(['Item'])
  })

  test('a vocabulary import under another local name', () => {
    const { model, diagnostics } = readAliased()
    expect(diagnostics).toEqual([])
    expect(model.contracts[0]!.members[0]).toMatchObject({ kind: 'value', type: { kind: 'int64' } })
  })

  test('types that no contract uses are not validated and not in the model', () => {
    const { model, diagnostics } = read('export type Unused = { a: string | null }\nexport interface A extends Contract { a(): void }\n')
    expect(diagnostics).toEqual([])
    expect(model.types).toEqual([])
  })

  test('several diagnostics in one file are all reported, in source order', () => {
    const { diagnostics } = read('export interface A extends Contract {\n  a(): bigint\n  b(): Date\n  c(x: null): void\n}\n')
    expect(diagnostics.map((d) => [d.code, d.line])).toEqual([
      ['BARE_BIGINT', 3],
      ['DATE_TYPE', 4],
      ['NULL_TYPE', 5],
    ])
  })
})

function readAliased() {
  return readContracts([
    {
      path: '/virtual/aliased.contract.ts',
      text: "import type { Contract as C, Value as V, Int64 as I } from '@gamitolab/contracts'\nexport interface A extends C { n: V<I> }\n",
    },
  ])
}
