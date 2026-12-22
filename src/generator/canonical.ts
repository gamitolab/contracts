import { createHash } from 'node:crypto'
import type { ContractModel, Member, NamedType, Parameter, PromiseResult, TypeRef } from './model'

/**
 * What the canonical form keeps; "What changes the hash" in the documentation of the contract language says the same.
 * One constant: change it here and every hash follows.
 * - `version` is written into the form, so a change to the rule changes every hash.
 * - `memberOrder: 'declaration'` keeps members in source order; `'name'` sorts them.
 * - `parameterNames: true` keeps parameter names; `false` drops them.
 * The strict setting is the default because member order and parameter names are part of the generated Swift and
 * Kotlin API (argument labels, declaration order), so two contracts that differ there do not give the same binary API.
 */
export interface CanonicalOptions {
  readonly version: number
  readonly memberOrder: 'declaration' | 'name'
  readonly parameterNames: boolean
}

export const CANONICAL_FORM: CanonicalOptions = { version: 1, memberOrder: 'declaration', parameterNames: true }

const TITLE = '@gamitolab/contracts canonical form'

const PRIMITIVES: Record<string, string> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  int64: 'Int64',
  uint64: 'UInt64',
  arrayBuffer: 'ArrayBuffer',
}

type Expand = (name: string) => string

function typeText(type: TypeRef, expand: Expand): string {
  switch (type.kind) {
    case 'optional':
      return `${typeText(type.type, expand)}|undefined`
    case 'array':
      return `${typeText(type.element, expand)}[]`
    case 'record':
      return `Record<string,${typeText(type.value, expand)}>`
    case 'named':
      return expand(type.name)
    default:
      return PRIMITIVES[type.kind]!
  }
}

/** The body of a named type; nested named types are written by `expand`. */
function bodyText(type: NamedType, expand: Expand): string {
  switch (type.kind) {
    case 'struct':
      return `struct{${type.fields.map((f) => `${f.name}${f.questionToken ? '?' : ''}:${typeText(f.type, expand)}`).join(',')}}`
    case 'stringEnum':
      return `enum(${type.values.map((v) => JSON.stringify(v)).join('|')})`
    case 'numericEnum':
      return `enum{${type.members.map((m) => `${m.name}=${m.value}`).join(',')}}`
    case 'union':
      return `union(${type.cases.map((c) => typeText(c, expand)).join('|')})`
  }
}

/** The shape of one named type with nested named types by name only: what the one-declaration-per-name rule (rule 1) compares. */
export function namedShape(type: NamedType): string {
  return `${type.name}=${bodyText(type, (name) => name)}`
}

function resultText(result: PromiseResult, expand: Expand): string {
  return result.kind === 'void' ? 'void' : typeText(result, expand)
}

function memberText(member: Member, options: CanonicalOptions, expand: Expand): string {
  if (member.kind === 'value') return `${member.name}:Value<${typeText(member.type, expand)}>`
  const parameter = (p: Parameter) => `${options.parameterNames ? p.name : ''}${p.questionToken ? '?' : ''}:${typeText(p.type, expand)}`
  const head = `${member.name}(${member.parameters.map(parameter).join(',')})`
  switch (member.kind) {
    case 'syncCall':
      return `${head}:${typeText(member.result, expand)}`
    case 'promiseCall':
      return `${head}:Promise<${resultText(member.result, expand)}>`
    case 'voidCall':
      return `${head}:void`
  }
}

/**
 * The canonical form of one contract: a title line with the form's version, the contract name, then one line per
 * member. Every named type is written out in full where it is used (`Name=struct{...}`), so a change to a struct
 * reaches every member that uses it. Locations, file names, comments and formatting never reach it.
 */
export function canonicalForm(contract: ContractModel, options: CanonicalOptions = CANONICAL_FORM): string {
  const types = new Map(contract.types.map((t) => [t.name, t]))
  const expand: Expand = (name) => {
    const type = types.get(name)
    if (type === undefined) throw new Error(`contract ${contract.name}: type ${name} is missing from contract.types`)
    return `${name}=${bodyText(type, expand)}`
  }
  const members =
    options.memberOrder === 'name' ? [...contract.members].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) : contract.members
  return [`${TITLE} ${options.version}`, `contract ${contract.name}`, ...members.map((m) => memberText(m, options, expand))].join('\n')
}

/** The contract hash: SHA-256 of the UTF-8 canonical form, 64 lower-case hex characters, not truncated. */
export function hashContract(contract: ContractModel, options: CanonicalOptions = CANONICAL_FORM): string {
  return createHash('sha256').update(canonicalForm(contract, options), 'utf8').digest('hex')
}
