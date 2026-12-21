/**
 * The generated TypeScript half, one file per contract file: the contract tokens the JS runtime consumes, the
 * contract's types re-exported, and the hash constant inside each token.
 */
import type { ContractModel, Member } from '../model'
import { SPEC, TS } from './names'
import type { NitroEmitters } from './nitro'
import type { ProvidedShape } from './wire'

export interface TsContext {
  /** Import specifier, from the generated file, of a contract or type source file (absolute path in). */
  importOf: (sourceFile: string) => string
  /** Import specifier, from the generated file, of a spec file name (`Shop.nitro.ts`). */
  specImport: (specFile: string) => string
  hash: (contract: ContractModel) => string
  header: string
  /** The wire shape of each member, by contract. */
  shapes: ReadonlyMap<string, ReadonlyMap<string, ProvidedShape>>
  nitro: Pick<NitroEmitters, 'provide'>
  /** What to import from the registry module. */
  registryImports: readonly string[]
}

const packed = (shape: ProvidedShape | undefined) => shape !== undefined && (shape.arguments !== undefined || shape.result !== undefined || shape.value !== undefined)

/**
 * What React hands over keeps the contract's own parameter list. For a member that crosses with generated
 * structs, the token's functions type says so, and `provide` packs and unpacks around the stored functions.
 * Returns the functions type and the provider expression passed to the static.
 */
export function packing(c: ContractModel, shapes: ReadonlyMap<string, ProvidedShape>, provider: string): { functions: string; argument: string } {
  const spec = `$${c.name}`
  const struct = `${spec}.${SPEC.providerStruct(c.name)}`
  const members = c.members.filter((m) => packed(shapes.get(m.name)))
  if (members.length === 0) return { functions: struct, argument: provider }
  const a = SPEC.argumentParameter
  const v = SPEC.resultField
  const typeFields: string[] = []
  const packers: string[] = []
  const omitted: string[] = []
  for (const m of members) {
    const shape = shapes.get(m.name)!
    if (m.kind === 'value') {
      const getter = SPEC.valueGetter(m.name)
      const listener = SPEC.valueListener(m.name)
      const t = `${spec}.${shape.value!.name}['${v}']`
      omitted.push(getter, listener)
      typeFields.push(`${getter}: () => ${t}`, `${listener}: (${SPEC.listenerParameter}: (${m.name}: ${t}) => void) => ReturnType<${struct}['${listener}']>`)
      packers.push(
        `${getter}: () => ({ ${v}: ${provider}.${getter}() }),`,
        `${listener}: (${SPEC.listenerParameter}) => ${provider}.${listener}((${m.name}) => ${SPEC.listenerParameter}({ ${v}: ${m.name} })),`,
      )
      continue
    }
    omitted.push(m.name)
    const args = shape.arguments
    const params = m.parameters.map((p, i) => `${p.name}${p.questionToken ? '?' : ''}: ${args ? `${spec}.${args.name}['${p.name}']` : `Parameters<${struct}['${m.name}']>[${i}]`}`)
    const resultType = shape.result ? `${spec}.${shape.result.name}['${v}']` : undefined
    const plain = m.kind === 'promiseCall' ? `Promise<${resultType ?? `Awaited<ReturnType<${struct}['${m.name}']>>`}>` : (resultType ?? `ReturnType<${struct}['${m.name}']>`)
    typeFields.push(`${m.name}: (${params.join(', ')}) => ${plain}`)
    const head = args ? `(${a})` : `(${m.parameters.map((p) => p.name).join(', ')})`
    const call = `${provider}.${m.name}(${m.parameters.map((p) => (args ? `${a}.${p.name}` : p.name)).join(', ')})`
    const body = !shape.result ? call : m.kind === 'promiseCall' ? `({ ${v}: await ${call} })` : `({ ${v}: ${call} })`
    packers.push(`${m.name}: ${m.kind === 'promiseCall' && shape.result ? 'async ' : ''}${head} => ${body},`)
  }
  const functions = `Omit<${struct}, ${omitted.map((n) => `'${n}'`).join(' | ')}> & {\n  ${typeFields.join('\n  ')}\n}`
  const argument = `{\n    ...${provider},\n    ${packers.join('\n    ')}\n  }`
  return { functions, argument }
}


function descriptor(member: Member): string {
  const kind = TS.memberKind[member.kind]
  if (member.kind !== 'value') return `{ kind: '${kind}' }`
  return `{ kind: '${kind}', get: '${SPEC.valueGetter(member.name)}', listen: '${SPEC.valueListener(member.name)}' }`
}

/** `js/registry.js` and its declarations: how the generated tokens reach the registry. */
export function registryFiles(module: { js: string[]; types: string[] }, header: string): { name: string; contents: string }[] {
  const file = (lines: string[]) => [header, ...lines, ''].join('\n')
  return [
    { name: `${TS.registryFile}.js`, contents: file(module.js) },
    { name: `${TS.registryFile}.d.ts`, contents: file(module.types) },
  ]
}

export function tsHalf(contracts: readonly ContractModel[], ctx: TsContext): string {
  const p = SPEC.staticParameters
  const lines = [ctx.header, `import type { ContractToken as $Token } from '${TS.runtimeModule}'`]
  lines.push(`import { ${ctx.registryImports.join(', ')} } from './${TS.registryFile}'`)
  // Contract sources, one namespace import per file; spec files, one per contract.
  const sources = [...new Set(contracts.map((c) => c.location.file))]
  sources.forEach((file, i) => lines.push(`import type * as $source${i} from '${ctx.importOf(file)}'`))
  for (const c of contracts) lines.push(`import type * as $${c.name} from '${ctx.specImport(SPEC.specFile(c.name))}'`)

  // Types the contracts reach, re-exported from the file that declares them.
  const byFile = new Map<string, Set<string>>()
  for (const c of contracts) {
    for (const t of c.types) byFile.set(t.location.file, (byFile.get(t.location.file) ?? new Set()).add(t.name))
  }
  if (byFile.size > 0) lines.push('')
  for (const [file, names] of [...byFile].sort(([a], [b]) => ctx.importOf(a).localeCompare(ctx.importOf(b)))) {
    lines.push(`export type { ${[...names].sort().join(', ')} } from '${ctx.importOf(file)}'`)
  }

  for (const c of contracts) {
    const shape = `$source${sources.indexOf(c.location.file)}.${c.name}`
    const hybrid = `$${c.name}.${SPEC.hostClass(c.name)}`
    const { functions, body } = ctx.nitro.provide(c, ctx.shapes.get(c.name) ?? new Map())
    const head = `  provide: (${p.hash}, ${p.provider}, ${p.scope}, ${p.enabled}) =>`
    lines.push(
      '',
      `export type ${c.name} = ${shape}`,
      `export const ${c.name}: $Token<${shape}, ${hybrid}, ${functions}> = {`,
      `  name: '${c.name}',`,
      `  hash: '${ctx.hash(c)}',`,
      '  members: {',
      ...c.members.map((m) => `    ${m.name}: ${descriptor(m)},`),
      '  },',
      // Whether the binary has this contract, so the runtime reports `unknown-contract` itself instead of reading a
      // TypeError. A registry that cannot be loaded counts as unknown.
      `  ${TS.tokenKnown}: () => {`,
      `    try {`,
      `      return typeof $registry().${SPEC.consumeStatic(c.name)} === 'function' && typeof $registry().${SPEC.provideStatic(c.name)} === 'function'`,
      `    } catch {`,
      `      return false`,
      `    }`,
      `  },`,
      `  ${TS.tokenConnect}: (drain, surfaceChanged) => $registry().${SPEC.connectStatic}(drain, surfaceChanged),`,
      `  ${TS.tokenDrain}: () => $registry().${SPEC.drainStatic}(),`,
      `  consume: (${p.hash}) => $registry().${SPEC.consumeStatic(c.name)}(${p.hash}),`,
      ...(body.length === 1 ? [`${head} ${body[0]!.replace(/^return /, '')},`] : [`${head} {`, ...body.map((l) => `    ${l}`), '  },']),
      '}',
    )
  }
  lines.push('')
  return lines.join('\n')
}
