/** Reads the function signatures of nitrogen's output and of the emitted adapters, so the tests can compare them. */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { kotlinWire, swiftWire, type Types } from '../../src/generator/emit/types'

/** Every file name under a folder (names only, the limit applies to each name). */
export const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [e.name]))
export const uncomment = (line: string) => line.replace(/\/\*[^*]*\*\/ ?/g, '').trim()

/** Method lines of a nitrogen Swift protocol, as `func name(params) throws -> R`. */
export function swiftProtocolMethods(text: string): string[] {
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
export function swiftSignature(line: string): string {
  const f = splitFunction(uncomment(line), /^(?:static )?func (\w+)\(/)
  if (f === undefined) return line
  const result = (f.rest.match(/^throws(?: -> (.*?))?\s*\{?$/)?.[1] ?? 'Void').replace(/^\((.*)\)$/, '$1')
  return `${f.name}(${f.params}) -> ${result}`
}

export function kotlinSpecMethods(text: string): string[] {
  return text
    .split('\n')
    .map(uncomment)
    .filter((l) => /^abstract fun /.test(l) || /^fun \w+\(/.test(l))
}

export function kotlinSignature(line: string): string {
  const f = splitFunction(uncomment(line), /^(?:abstract |override )?fun (\w+)\(/)
  if (f === undefined) return line
  const result = f.rest.match(/^: (.*?)(?:\s*=.*|\s*\{.*)?$/)?.[1] ?? 'Unit'
  return `${f.name}(${f.params}) -> ${result}`
}

/** The types of the cases of a union, in order, in nitrogen's Swift enum and in its Kotlin sealed class. */
export const swiftCases = (text: string) => [...text.matchAll(/^ {2}case \w+\((.+)\)$/gm)].map((m) => m[1]!)
export const kotlinCases = (text: string) => [...text.matchAll(/^ {2}data class \w+\(@DoNotStrip val value: (.+?)\):/gm)].map((m) => m[1]!)

/** The same, as the adapters take them, by the name nitrogen knows the union by: they convert each case to the one with its number. */
export const unionCases = (types: Types) =>
  [...types.values()].flatMap((t) => (t.kind === 'union' ? [[swiftWire({ kind: 'named', name: t.name }, types), { swift: t.cases.map((c) => swiftWire(c, types)), kotlin: t.cases.map((c) => kotlinWire(c, types)) }] as const] : []))
