/**
 * What Nitro 0.37 cannot build. Its nitrogen takes these types and writes C++, Kotlin or Swift that does not compile,
 * so the contract is refused, with what to write instead, before anything is written. Nitro 1.0 builds them all. The
 * list comes from compiling every type in every position of a contract, for iOS and for Android, with Nitro 0.37.2.
 */
import { diagnostic, type Diagnostic } from '../diagnostics'
import type { ContractModel, NamedType, TypeRef } from '../model'
import { enumEntryName } from './names'

const NITRO = 'Nitro 0.37 does not build'

/** Swift does not see a C++ type with more templates than this inside each other. */
const DEEPEST = 8

/** The templates that nitrogen puts around the answer of a call and around the one of a Promise. */
const AROUND = { argument: 0, answer: 1, promise: 3 } as const

/** How many templates are inside each other in the C++ type of `t`; a number, an enum and a struct are -1. */
function depth(t: TypeRef, types: ReadonlyMap<string, NamedType>): number {
  switch (t.kind) {
    case 'string':
      return 1
    case 'arrayBuffer':
      return 0
    case 'optional':
      return 1 + depth(t.type, types)
    case 'array':
      return 2 + depth(t.element, types)
    case 'record':
      return 3 + Math.max(1, depth(t.value, types))
    case 'named':
      return types.get(t.name)?.kind === 'union' ? 0 : -1
    default:
      return -1
  }
}

/** What is wrong with the lists and records of `t`, outermost first. */
function insideOf(t: TypeRef): string[] {
  switch (t.kind) {
    case 'optional':
      return insideOf(t.type)
    case 'array':
      if (t.element.kind === 'boolean') return [`${NITRO} a list of booleans; make it a list of a named type, such as \`{ isOn: boolean }\``]
      if (t.element.kind === 'uint64') return [UINT64_INSIDE]
      return insideOf(t.element)
    case 'record':
      if (t.value.kind === 'uint64') return [UINT64_INSIDE]
      return [...(t.value.kind === 'array' ? [`${NITRO} a list directly inside a record; put the list in a named type, such as \`{ items: string[] }\``] : []), ...insideOf(t.value)]
    default:
      return []
  }
}
const UINT64_INSIDE = `${NITRO} a \`UInt64\` inside a list or a record; use \`Int64\`, or a named type with a \`UInt64\` field`

export function refusals037(contracts: readonly ContractModel[], types: readonly NamedType[]): Diagnostic[] {
  const index = new Map(types.map((t) => [t.name, t]))
  const problems = (t: TypeRef, around: number) => {
    const inside = insideOf(t)
    const tooDeep = around + depth(t, index) > DEEPEST
    return inside.length > 0 || !tooDeep ? inside : [`${NITRO} this for iOS: too many lists and records inside each other; put the inner one in a named type`]
  }

  const ofMembers = contracts.flatMap((c) =>
    c.members.flatMap((m) => {
      const report = (found: string[], location = m.location) => found.map((message) => diagnostic('NITRO_LIMIT', location, message, { contract: c.name, member: m.name }))
      if (m.kind === 'value') return report(problems(m.type, AROUND.answer))
      const answer = m.kind === 'voidCall' || m.result.kind === 'void' ? [] : problems(m.result, m.kind === 'promiseCall' ? AROUND.promise : AROUND.answer)
      return [...m.parameters.flatMap((p) => report(problems(p.type, AROUND.argument), p.location)), ...report(answer)]
    }),
  )

  const digit = (type: NamedType, name: string) => `${NITRO} "${name}" of "${type.name}" for iOS, because it starts with a digit; start it with a letter`
  const startsWithDigit = (name: string) => /^_*\d/.test(enumEntryName(name))
  const ofTypes = types.flatMap((type) => {
    const report = (message: string, location = type.location) => diagnostic('NITRO_LIMIT', location, message)
    switch (type.kind) {
      case 'struct':
        return type.fields.flatMap((f) => problems(f.type, AROUND.argument).map((message) => report(`the field "${f.name}" of "${type.name}": ${message}`, f.location)))
      case 'union':
        return type.cases.some((c) => c.kind === 'uint64') ? [report(`${NITRO} "${type.name}", a union with a \`UInt64\`; use \`Int64\``)] : []
      case 'stringEnum':
        return type.values.filter(startsWithDigit).map((value) => report(digit(type, value)))
      case 'numericEnum':
        return type.members.filter((x) => startsWithDigit(x.name)).map((x) => report(digit(type, x.name)))
    }
  })
  return [...ofMembers, ...ofTypes]
}
