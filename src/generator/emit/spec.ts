/**
 * The Nitro specs: one `<Contract>.nitro.ts` per contract (its structs and enums; the host-provided class;
 * the React-provided struct of functions) and one `Contracts.nitro.ts` for the module (the
 * statics that carry the hash, the registration handle and the value subscription).
 */
import type { ContractModel, Member, NamedType, Parameter, PrimitiveKind } from '../model'
import { NITRO_MODULE, SPEC } from './names'
import { specType, usesKinds, type Types } from './types'
import { shapeStructs, type ProvidedShape } from './wire'

export interface SpecContext {
  types: Types
  /** The contract whose spec file declares each named type. */
  owner: ReadonlyMap<string, string>
  header: (source: string) => string
  /** The wire shape of each member of the contract being emitted. */
  shapes: ReadonlyMap<string, ProvidedShape>
}

const params = (parameters: readonly Parameter[]) =>
  parameters.map((p) => (p.questionToken && p.type.kind === 'optional' ? `${p.name}?: ${specType(p.type.type)}` : `${p.name}: ${specType(p.type)}`)).join(', ')

/** The members of the host class, one line each (`Value<T>` becomes a getter and a listener). */
export function hostMemberLines(member: Member): string[] {
  switch (member.kind) {
    case 'syncCall':
      return [`${member.name}(${params(member.parameters)}): ${specType(member.result)}`]
    case 'promiseCall':
      return [`${member.name}(${params(member.parameters)}): Promise<${member.result.kind === 'void' ? 'void' : specType(member.result)}>`]
    case 'voidCall':
      return [`${member.name}(${params(member.parameters)}): void`]
    case 'value': {
      const t = specType(member.type)
      return [
        `${SPEC.valueGetter(member.name)}(): ${t}`,
        `${SPEC.valueListener(member.name)}(${SPEC.listenerParameter}: (${member.name}: ${t}) => void): ${SPEC.valueSubscription}`,
      ]
    }
  }
}

/** The fields of the React provider struct, one function-typed field per member, in its wire shape. */
export function providerFieldLines(member: Member, shape: ProvidedShape = {}): string[] {
  if (member.kind === 'value') {
    const t = shape.value?.name ?? specType(member.type)
    return [
      `${SPEC.valueGetter(member.name)}: () => ${t}`,
      `${SPEC.valueListener(member.name)}: (${SPEC.listenerParameter}: (${member.name}: ${t}) => void) => ${SPEC.valueSubscription}`,
    ]
  }
  const ps = shape.arguments ? `${SPEC.argumentParameter}: ${shape.arguments.name}` : params(member.parameters)
  switch (member.kind) {
    case 'syncCall':
      return [`${member.name}: (${ps}) => ${shape.result?.name ?? specType(member.result)}`]
    case 'promiseCall':
      return [`${member.name}: (${ps}) => Promise<${member.result.kind === 'void' ? 'void' : (shape.result?.name ?? specType(member.result))}>`]
    case 'voidCall':
      return [`${member.name}: (${ps}) => void`]
  }
}

export function typeDeclaration(type: NamedType): string[] {
  switch (type.kind) {
    case 'struct':
      return [`export type ${type.name} = {`, ...type.fields.map((f) => `  ${f.name}${f.questionToken && f.type.kind === 'optional' ? `?: ${specType(f.type.type)}` : `: ${specType(f.type)}`}`), '}']
    case 'stringEnum':
      return [`export type ${type.name} = ${type.values.map((v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(' | ')}`]
    case 'numericEnum':
      return [`export enum ${type.name} {`, ...type.members.map((m) => `  ${m.name} = ${m.value},`), '}']
    case 'union':
      return [`export type ${type.name} = ${type.cases.map(specType).join(' | ')}`]
  }
}

function nitroCoreImport(kinds: ReadonlySet<PrimitiveKind>, withDecorators: boolean): string {
  const names = withDecorators ? ['Android', 'iOS', 'type HybridObject'] : []
  if (kinds.has('int64')) names.push(`type ${SPEC.int64}`)
  if (kinds.has('uint64')) names.push(`type ${SPEC.uint64}`)
  return `import { ${names.join(', ')} } from '${NITRO_MODULE.runtimePackage}'`
}

const decorators = (hybridClass: string) => [
  `@iOS({ language: 'swift', implementation: { className: '${SPEC.implementation(hybridClass)}' } })`,
  `@Android({ language: 'kotlin', implementation: { className: '${SPEC.implementation(hybridClass)}' } })`,
]

export function contractSpec(contract: ContractModel, source: string, ctx: SpecContext): string {
  const own = contract.types.filter((t) => ctx.owner.get(t.name) === contract.name)
  const kinds = new Set<PrimitiveKind>()
  for (const m of contract.members) {
    if (m.kind === 'value') usesKinds(m.type, ctx.types, kinds)
    else {
      for (const p of m.parameters) usesKinds(p.type, ctx.types, kinds)
      if (m.kind === 'syncCall') usesKinds(m.result, ctx.types, kinds)
      if (m.kind === 'promiseCall' && m.result.kind !== 'void') usesKinds(m.result, ctx.types, kinds)
    }
  }
  // Imports of types declared in another contract's spec file, by file.
  const imported = new Map<string, string[]>()
  for (const t of contract.types) {
    const owner = ctx.owner.get(t.name)!
    if (owner === contract.name) continue
    imported.set(owner, [...(imported.get(owner) ?? []), t.name])
  }
  const lines = [ctx.header(source), nitroCoreImport(kinds, true)]
  if (contract.members.some((m) => m.kind === 'value')) lines.push(`import type { ${SPEC.valueSubscription} } from './${SPEC.registryFile.replace(/\.ts$/, '')}'`)
  for (const [owner, names] of [...imported].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`import type { ${[...names].sort().join(', ')} } from './${SPEC.specFile(owner).replace(/\.ts$/, '')}'`)
  }
  lines.push('', `export * from '#nitro/${SPEC.hostClass(contract.name)}'`)
  for (const t of own) lines.push('', ...typeDeclaration(t))
  const generated = shapeStructs(ctx.shapes)
  if (generated.length > 0) lines.push('', '/** The argument, result and value structs of members provided from JS. */')
  for (const [i, t] of generated.entries()) lines.push(...(i === 0 ? [] : ['']), ...typeDeclaration(t))
  lines.push(
    '',
    `/** \`${contract.name}\` provided by the host and consumed from JS. */`,
    ...decorators(SPEC.hostClass(contract.name)),
    `export declare class ${SPEC.hostClass(contract.name)} extends HybridObject {`,
    ...contract.members.flatMap(hostMemberLines).map((l) => `  ${l}`),
    '}',
    '',
    `/** \`${contract.name}\` provided from JS: the functions native stores and calls. */`,
    `export type ${SPEC.providerStruct(contract.name)} = {`,
    ...contract.members.flatMap((m) => providerFieldLines(m, ctx.shapes.get(m.name))).map((l) => `  ${l}`),
    '}',
    '',
  )
  return lines.join('\n')
}

export function registrySpec(contracts: readonly ContractModel[], header: string): string {
  const p = SPEC.staticParameters
  const lines = [header, `import { Android, iOS, type HybridObject } from '${NITRO_MODULE.runtimePackage}'`]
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

/**
 * The registry for no contract: what the package ships as `generated/specs/Contracts.nitro.ts` in place of an app's
 * contract code (test/module/module.test.ts compares the two). nitrogen accepts it, so `nitro-ui prepare` passes in a
 * project that has the package and no generated code yet; the library's own Swift and Gradle builds still stop,
 * since they look for the generated facade (`Package.swift`, `android/library/build.gradle.kts`).
 */
export function emptyRegistrySpec(): string {
  return registrySpec(
    [],
    [
      "// Shipped by @gamitolab/contracts in place of an app's contract code: the registry for no contract, which",
      '// nitrogen accepts. `contracts generate` (README "Generating") replaces this file. Do not edit.',
    ].join('\n'),
  )
}
