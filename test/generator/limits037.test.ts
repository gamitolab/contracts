/** What Nitro 0.37 cannot build is refused with what to write instead, and nothing else is. */
import { describe, expect, test } from 'bun:test'
import { NITRO_LINES } from '../../src/generator/emit/lines'
import type { NitroLine } from '../../src/generator/emit/nitro'
import { ONLY_NITRO_1, readSet, SETS, type SetName } from '../emit/helpers'
import { read } from './helpers'

/** The refusals of a contract `C` with one member, or of a type and a contract that uses it. */
function refusals(source: string, line: NitroLine = '0.37') {
  const { model, diagnostics } = read(`export type Item = { label: string }\n${source}`)
  expect(diagnostics).toEqual([])
  return NITRO_LINES[line].refusals(model.contracts, model.types)
}
const member = (text: string) => `export interface C extends Contract { ${text} }`

const LIST_OF_BOOLEANS = 'Nitro 0.37 does not build a list of booleans; make it a list of a named type, such as `{ isOn: boolean }`'
const UINT64_INSIDE = 'Nitro 0.37 does not build a `UInt64` inside a list or a record; use `Int64`, or a named type with a `UInt64` field'
const LIST_IN_RECORD = 'Nitro 0.37 does not build a list directly inside a record; put the list in a named type, such as `{ items: string[] }`'
const TOO_DEEP = 'Nitro 0.37 does not build this for iOS: too many lists and records inside each other; put the inner one in a named type'

describe('Nitro 0.37 refuses what it cannot build', () => {
  const refused: [string, string[]][] = [
    ['a(x: boolean[]): void', [LIST_OF_BOOLEANS]],
    ['a(): boolean[]', [LIST_OF_BOOLEANS]],
    ['x: Value<boolean[] | undefined>', [LIST_OF_BOOLEANS]],
    ['a(x: UInt64[]): void', [UINT64_INSIDE]],
    ['a(x: Record<string, UInt64>): void', [UINT64_INSIDE]],
    ['a(): Promise<Record<string, number[]>>', [LIST_IN_RECORD]],
    ['a(x: Record<string, Item[]> | undefined): void', [LIST_IN_RECORD]],
    ['a(x: Record<string, boolean[]>): void', [LIST_IN_RECORD, LIST_OF_BOOLEANS]],
    // Three lists cross as a parameter and as an answer; a Promise adds three levels of its own.
    ['a(): Promise<string[][][]>', [TOO_DEEP]],
    ['a(): Promise<string[][] | undefined>', [TOO_DEEP]],
    ['a(): Promise<Record<string, Item>[]>', [TOO_DEEP]],
    ['a(): Promise<Record<string, Record<string, number>>>', [TOO_DEEP]],
    ['a(): Record<string, number>[][]', [TOO_DEEP]],
    ['x: Value<Record<string, number>[][]>', [TOO_DEEP]],
    ['a(x: string[][][][]): void', [TOO_DEEP]],
  ]
  for (const [text, messages] of refused) {
    test(text, () => {
      const found = refusals(member(text))
      expect(found.map((d) => d.message)).toEqual(messages)
      for (const d of found) expect({ code: d.code, contract: d.contract, member: d.member, line: d.line }).toEqual({ code: 'NITRO_LIMIT', contract: 'C', member: text[0]!, line: 3 })
    })
  }

  test('the field of a type, once, and where it is written', () => {
    const found = refusals('export type Flags = {\n  on: boolean[]\n}\nexport interface A extends Contract { a(x: Flags): Flags }\nexport interface B extends Contract { b(x: Flags): void }')
    expect(found.map((d) => ({ line: d.line, message: d.message }))).toEqual([{ line: 4, message: `the field "on" of "Flags": ${LIST_OF_BOOLEANS}` }])
  })

  test('a union with a `UInt64`', () => {
    const found = refusals(`export type Key = string | UInt64\n${member('a(x: Key): void')}`)
    expect(found.map((d) => d.message)).toEqual(['Nitro 0.37 does not build "Key", a union with a `UInt64`; use `Int64`'])
  })

  test('a text that starts with a digit once the other characters are gone, and the same in the names of an enum', () => {
    const found = refusals(`export type Mode = '2d' | '-3d' | 'flat'\nexport enum Step { _1 = 1, Two = 2 }\n${member('a(x: Mode, y: Step): void')}`)
    expect(found.map((d) => d.message)).toEqual([
      'Nitro 0.37 does not build "2d" of "Mode" for iOS, because it starts with a digit; start it with a letter',
      'Nitro 0.37 does not build "-3d" of "Mode" for iOS, because it starts with a digit; start it with a letter',
      'Nitro 0.37 does not build "_1" of "Step" for iOS, because it starts with a digit; start it with a letter',
    ])
  })
})

describe('Nitro 0.37 takes the rest', () => {
  for (const text of [
    'a(x: UInt64, y?: UInt64): UInt64 | undefined',
    'a(x: string[][][], y: Record<string, Record<string, string>>, z: Record<string, string>[]): string[][][]',
    'a(): Promise<number[][][]>',
    'a(): Promise<Record<string, string>>',
    'a(): Promise<Item[][] | undefined>',
    'x: Value<Record<string, Item> | undefined>',
  ]) {
    test(text, () => expect(refusals(member(text))).toEqual([]))
  }

  for (const set of Object.keys(SETS) as SetName[]) {
    test(`the ${set} contracts${ONLY_NITRO_1.has(set) ? ', which only Nitro 1.0 builds' : ''}`, () => {
      const { contracts, types } = readSet(set)
      expect(NITRO_LINES['0.37'].refusals(contracts, types).length > 0).toBe(ONLY_NITRO_1.has(set))
      expect(NITRO_LINES['1.0'].refusals(contracts, types)).toEqual([])
    })
  }
})
