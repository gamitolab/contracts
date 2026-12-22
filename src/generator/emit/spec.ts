/**
 * The Nitro specs: one `<Contract>.nitro.ts` per contract (its structs and enums; the host-provided class;
 * the React-provided struct of functions) and one `Contracts.nitro.ts` for the module (the
 * statics that carry the hash, the registration handle and the value subscription).
 */
import type { ContractModel, Member, NamedType, Parameter, PrimitiveKind } from '../model'
import { SPEC } from './names'
import { listened, SpecTypes, usesKinds, wireName, type Types } from './types'
import { shapeStructs, type ProvidedShape } from './wire'

export interface SpecContext {
  /** The npm package Nitro's types come from. */
  nitro: string
  types: Types
  /** The contract whose spec file declares each named type. */
  owner: ReadonlyMap<string, string>
  header: (source: string) => string
  /** The wire shape of each member of the contract being emitted. */
  shapes: ReadonlyMap<string, ProvidedShape>
}

const params = (parameters: readonly Parameter[], spec: SpecTypes) => parameters.map((p) => spec.field(p)).join(', ')

/** The members of the host class, one line each (`Value<T>` becomes a getter and a listener). */
export function hostMemberLines(member: Member, spec: SpecTypes): string[] {
  switch (member.kind) {
    case 'syncCall':
      return [`${member.name}(${params(member.parameters, spec)}): ${spec.type(member.result)}`]
    case 'promiseCall':
      return [`${member.name}(${params(member.parameters, spec)}): Promise<${member.result.kind === 'void' ? 'void' : spec.type(member.result)}>`]
    case 'voidCall':
      return [`${member.name}(${params(member.parameters, spec)}): void`]
    case 'value':
      return [
        `${SPEC.valueGetter(member.name)}(): ${spec.type(member.type)}`,
        `${SPEC.valueListener(member.name)}(${SPEC.listenerParameter}: (${member.name}: ${spec.type(listened(member.type, spec.types))}) => void): ${SPEC.valueSubscription}`,
      ]
  }
}

/** The fields of the React provider struct, one function-typed field per member, in its wire shape. */
export function providerFieldLines(member: Member, shape: ProvidedShape, spec: SpecTypes): string[] {
  if (member.kind === 'value') {
    const t = shape.value?.name ?? spec.type(member.type)
    return [
      `${SPEC.valueGetter(member.name)}: () => ${t}`,
      `${SPEC.valueListener(member.name)}: (${SPEC.listenerParameter}: (${member.name}: ${t}) => void) => ${SPEC.valueSubscription}`,
    ]
  }
  const ps = shape.arguments ? `${SPEC.argumentParameter}: ${shape.arguments.name}` : params(member.parameters, spec)
  switch (member.kind) {
    case 'syncCall':
      return [`${member.name}: (${ps}) => ${shape.result?.name ?? spec.type(member.result)}`]
    case 'promiseCall':
      return [`${member.name}: (${ps}) => Promise<${member.result.kind === 'void' ? 'void' : (shape.result?.name ?? spec.type(member.result))}>`]
    case 'voidCall':
      return [`${member.name}: (${ps}) => void`]
  }
}

export function typeDeclaration(type: NamedType, spec: SpecTypes): string[] {
  switch (type.kind) {
    case 'struct':
      return [`export type ${type.name} = {`, ...type.fields.map((f) => `  ${spec.field(f)}`), '}']
    case 'stringEnum':
      return [`export type ${type.name} = ${type.values.map((v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(' | ')}`]
    case 'numericEnum':
      return [`export enum ${type.name} {`, ...type.members.map((m) => `  ${m.name} = ${m.value},`), '}']
    case 'union':
      return [`export type ${type.name} = ${type.cases.map((c) => spec.type(c)).join(' | ')}`]
  }
}

/** The types of a contract that its own spec declares; the others come from the spec of their contract. */
export const ownTypes = (contract: ContractModel, ctx: SpecContext) =>
  contract.types.filter((t) => ctx.owner.get(t.name) === contract.name && wireName(t.name, ctx.types) === t.name)

/** The import lines of a contract's spec: Nitro's types, the value subscription, and types other contracts declare. */
export function specImports(contract: ContractModel, ctx: SpecContext, nitroImport: (integers: readonly string[]) => string): string[] {
  const kinds = new Set<PrimitiveKind>()
  for (const m of contract.members) {
    if (m.kind === 'value') usesKinds(m.type, ctx.types, kinds)
    else {
      for (const p of m.parameters) usesKinds(p.type, ctx.types, kinds)
      if (m.kind === 'syncCall') usesKinds(m.result, ctx.types, kinds)
      if (m.kind === 'promiseCall' && m.result.kind !== 'void') usesKinds(m.result, ctx.types, kinds)
    }
  }
  const lines = [nitroImport([...(kinds.has('int64') ? [SPEC.int64] : []), ...(kinds.has('uint64') ? [SPEC.uint64] : [])])]
  if (contract.members.some((m) => m.kind === 'value')) lines.push(`import type { ${SPEC.valueSubscription} } from './${SPEC.registryFile.replace(/\.ts$/, '')}'`)
  // Types declared in another contract's spec file, by file.
  const imported = new Map<string, string[]>()
  for (const name of new Set(contract.types.map((t) => wireName(t.name, ctx.types)))) {
    const owner = ctx.owner.get(name)!
    if (owner !== contract.name) imported.set(owner, [...(imported.get(owner) ?? []), name])
  }
  for (const [owner, names] of [...imported].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`import type { ${[...names].sort().join(', ')} } from './${SPEC.specFile(owner).replace(/\.ts$/, '')}'`)
  }
  return lines
}

const decorators = (hybridClass: string) => [
  `@iOS({ language: 'swift', implementation: { className: '${SPEC.implementation(hybridClass)}' } })`,
  `@Android({ language: 'kotlin', implementation: { className: '${SPEC.implementation(hybridClass)}' } })`,
]

export function contractSpec(contract: ContractModel, source: string, ctx: SpecContext): string {
  const spec = new SpecTypes(ctx.types)
  const own = ownTypes(contract, ctx).flatMap((t) => ['', ...typeDeclaration(t, spec)])
  const generated = shapeStructs(ctx.shapes).flatMap((t, i) => ['', ...(i === 0 ? ['/** The argument, result and value structs of members provided from JS. */'] : []), ...typeDeclaration(t, spec)])
  const host = contract.members.flatMap((m) => hostMemberLines(m, spec)).map((l) => `  ${l}`)
  const provider = contract.members.flatMap((m) => providerFieldLines(m, ctx.shapes.get(m.name) ?? {}, spec)).map((l) => `  ${l}`)
  return [
    ctx.header(source),
    ...specImports(contract, ctx, (integers) => `import { ${['Android', 'iOS', 'type HybridObject', ...integers.map((i) => `type ${i}`)].join(', ')} } from '${ctx.nitro}'`),
    '',
    `export * from '#nitro/${SPEC.hostClass(contract.name)}'`,
    ...own,
    ...spec.declarations().flatMap((line) => ['', line]),
    ...generated,
    '',
    `/** \`${contract.name}\` provided by the host and consumed from JS. */`,
    ...decorators(SPEC.hostClass(contract.name)),
    `export declare class ${SPEC.hostClass(contract.name)} extends HybridObject {`,
    ...host,
    '}',
    '',
    `/** \`${contract.name}\` provided from JS: the functions native stores and calls. */`,
    `export type ${SPEC.providerStruct(contract.name)} = {`,
    ...provider,
    '}',
    '',
  ].join('\n')
}

export function registrySpec(contracts: readonly ContractModel[], header: string, nitro: string): string {
  const p = SPEC.staticParameters
  const lines = [header, `import { Android, iOS, type HybridObject } from '${nitro}'`]
  for (const c of contracts) {
    lines.push(`import type { ${SPEC.hostClass(c.name)}, ${SPEC.providerStruct(c.name)} } from './${SPEC.specFile(c.name).replace(/\.ts$/, '')}'`)
  }
  lines.push(
    '',
    `export * from '#nitro/${SPEC.registrationClass}'`,
    `export * from '#nitro/${SPEC.registryClass}'`,
    '',
    '/** Returned by every value listener: `remove()` stops the notifications. */',
    `export type ${SPEC.valueSubscription} = {`,
    `  ${SPEC.valueSubscriptionRemove}: () => void`,
    '}',
    '',
    '/** The handle of a provider registered from JS. */',
    ...decorators(SPEC.registrationClass),
    `export declare class ${SPEC.registrationClass} extends HybridObject {`,
    `  ${SPEC.registrationMethods.setEnabled}(enabled: boolean): void`,
    `  ${SPEC.registrationMethods.withdraw}(): void`,
    '}',
    '',
    '/** One static per contract to consume it from JS and one to provide it from JS; each carries the JS hash. */',
    ...decorators(SPEC.registryClass),
    `export declare class ${SPEC.registryClass} extends HybridObject {`,
    `  static ${SPEC.connectStatic}(drain: () => void, surfaceChanged: (id: string, isActive: boolean) => void): void`,
    `  static ${SPEC.drainStatic}(): void`,
  )
  for (const c of contracts) {
    lines.push(
      `  static ${SPEC.consumeStatic(c.name)}(${p.hash}: string): ${SPEC.hostClass(c.name)}`,
      `  static ${SPEC.provideStatic(c.name)}(${p.hash}: string, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: string | undefined, ${p.enabled}: boolean): ${SPEC.registrationClass}`,
    )
  }
  lines.push('}', '')
  return lines.join('\n')
}
