/**
 * Kotlin output, the same split as Swift: per contract an app-facing file in the facade package and an adapter file
 * in nitrogen's package; per module the registry class and the registration handle. Promise members are
 * `suspend fun` on the app side. The app-facing file names no Nitro or JNI type.
 *
 * What one file uses of another is never `internal`: the app reaches the module through a link, and when only some of
 * its files changed, the Kotlin compiler takes the rest for another module. It is behind the opt-in marker instead.
 */
import type { ContractModel, Member, NamedType, Parameter, TypeRef } from '../model'
import { KOTLIN, SPEC, enumEntryName, freeName, type ModuleNames } from './names'
import { closureNames, consumerField } from './swift'
import type { ProvidedShape } from './wire'
import { HelperSet, fieldPosition, paramPosition, kotlinConvert, kotlinFacade, kotlinHelpers, kotlinWire, type Types } from './types'

const indent = (lines: readonly string[], by = '  ') => lines.map((l) => (l === '' ? '' : `${by}${l}`))

const facadeParams = (parameters: readonly Parameter[]) => parameters.map((p) => `${p.name}: ${kotlinFacade(p.type)}`).join(', ')
const facadeTypes = (parameters: readonly Parameter[]) => parameters.map((p) => kotlinFacade(p.type)).join(', ')

function facadeType(type: NamedType): string[] {
  switch (type.kind) {
    case 'struct':
      return [`data class ${type.name}(`, ...indent(type.fields.map((f) => `val ${f.name}: ${kotlinFacade(f.type)},`)), ')']
    case 'stringEnum':
      return [`enum class ${type.name}(val ${KOTLIN.enumValue}: String) {`, ...indent(type.values.map((v, i, all) => `${enumEntryName(v)}(${JSON.stringify(v).replace(/\$/g, '\\$')})${i === all.length - 1 ? ';' : ','}`)), '}']
    case 'numericEnum':
      return [`enum class ${type.name}(val ${KOTLIN.enumValue}: Int) {`, ...indent(type.members.map((m, i, all) => `${enumEntryName(m.name)}(${m.value})${i === all.length - 1 ? ';' : ','}`)), '}']
    case 'union':
      return [
        `sealed class ${type.name} {`,
        ...indent(
          type.cases.map((c) => {
            if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
            return `data class ${KOTLIN.unionCase[c.kind]}(val value: ${kotlinFacade(c)}) : ${type.name}()`
          }),
        ),
        '}',
      ]
  }
}

function providerRequirement(m: Member): string[] {
  switch (m.kind) {
    case 'syncCall':
      return [`fun ${m.name}(${facadeParams(m.parameters)}): ${kotlinFacade(m.result)}`]
    case 'promiseCall':
      return [`suspend fun ${m.name}(${facadeParams(m.parameters)})${m.result.kind === 'void' ? '' : `: ${kotlinFacade(m.result)}`}`]
    case 'voidCall':
      return [`fun ${m.name}(${facadeParams(m.parameters)})`]
    case 'value':
      return [`val ${m.name}: ProvidedValue<${kotlinFacade(m.type)}>`]
  }
}

function functionFieldType(m: Member): string {
  const args = m.kind === 'value' ? '' : facadeTypes(m.parameters)
  switch (m.kind) {
    case 'syncCall':
      return `(${args}) -> ${kotlinFacade(m.result)}`
    case 'promiseCall':
      return `suspend (${args}) -> ${m.result.kind === 'void' ? 'Unit' : kotlinFacade(m.result)}`
    case 'voidCall':
      return `(${args}) -> Unit`
    case 'value':
      return `JSValueSource<${kotlinFacade(m.type)}>`
  }
}

function consumerMember(contract: string, m: Member, target: string): string[] {
  const names = (m.kind === 'value' ? [] : m.parameters).map((p) => p.name)
  const own = names.includes(target) ? `this.${target}` : target
  const call = (kind: string) => `ContractCall.${kind}(${contract}, ${JSON.stringify(m.name)}, ${own},`
  const to = freeName('it', names)
  const ask = `{ ${to === 'it' ? '' : `${to} -> `}${to}.${m.name}(${names.join(', ')}) }`
  switch (m.kind) {
    case 'syncCall':
      return [`fun ${m.name}(${facadeParams(m.parameters)}): ${kotlinFacade(m.result)} =`, `  ${call('sync')} ${ask}, ${ask})`]
    case 'promiseCall':
      return [`suspend fun ${m.name}(${facadeParams(m.parameters)})${m.result.kind === 'void' ? '' : `: ${kotlinFacade(m.result)}`} =`, `  ${call('promise')} ${ask}, ${ask})`]
    case 'voidCall':
      return [`fun ${m.name}(${facadeParams(m.parameters)}): Unit =`, `  ${call('void')} ${ask}, ${ask})`]
    case 'value':
      return [`val ${m.name}: ConsumedValue<${kotlinFacade(m.type)}>`, `  get() = ${call('value')} { it.${m.name} }, { it.${m.name} })`]
  }
}

/** The runtime's types an app-facing file uses. */
function facadeImports(contract: ContractModel): string[] {
  const hasValue = contract.members.some((m) => m.kind === 'value')
  const types = ['ConsumerTarget', KOTLIN.contractClass, 'ContractCall', KOTLIN.optIn, ...(hasValue ? [KOTLIN.consumedValue, 'JSValueSource', KOTLIN.providedValue] : [])]
  return types.sort().map((name) => `import ${KOTLIN.runtimePackage}.${name}`)
}

export function kotlinFacadeFile(contract: ContractModel, hash: string, ownTypes: readonly NamedType[], header: string, names: ModuleNames): string {
  const c = contract.name
  const target = freeName('target', contract.members.map((m) => m.name))
  const lines = [
    header,
    `@file:OptIn(${KOTLIN.optIn}::class)`,
    '',
    `package ${names.kotlin}`,
    '',
    ...facadeImports(contract),
    '',
    `/** The \`${c}\` contract. Pass \`${c}\` to \`${KOTLIN.entryPoint}.provide\` and \`${KOTLIN.entryPoint}.consume\`. */`,
    `object ${c} : ${KOTLIN.contractClass}<${KOTLIN.providerInterface(c)}, ${KOTLIN.consumer(c)}, ${KOTLIN.functions(c)}>() {`,
    `  override val name: String = ${JSON.stringify(c)}`,
    `  override val hash: String = ${JSON.stringify(hash)}`,
    `  override fun consumer(target: ConsumerTarget): ${KOTLIN.consumer(c)} = ${KOTLIN.consumer(c)}(target)`,
    '}',
  ]
  for (const t of ownTypes) lines.push('', ...facadeType(t))
  lines.push(
    '',
    `/** What the host implements to provide \`${c}\`. Sync members run on the main thread while JavaScript waits. */`,
    `interface ${KOTLIN.providerInterface(c)} {`,
    ...indent(contract.members.flatMap(providerRequirement)),
    '}',
    '',
    `/** What \`${KOTLIN.entryPoint}.consume(${c})\` returns. Each call goes to whoever provides \`${c}\` when it is made. */`,
    `class ${KOTLIN.consumer(c)} internal constructor(private val ${target}: ConsumerTarget) {`,
  )
  contract.members.forEach((m, i) => lines.push(...(i === 0 ? [] : ['']), ...indent(consumerMember(c, m, target))))
  lines.push(
    '}',
    '',
    `/** The functions of \`${c}\` provided from JavaScript, as Kotlin functions. Built by the library; not for app code. */`,
    `class ${KOTLIN.functions(c)} @${KOTLIN.optIn} constructor(`,
    ...indent(contract.members.map((m) => `internal val ${m.name}: ${functionFieldType(m)},`)),
    ')',
    '',
  )
  return lines.join('\n')
}

// ---------------------------------------------------------------------------------------------------------------
// Adapter (nitrogen's package)

const wireParams = (parameters: readonly Parameter[], types: Types) => parameters.map((p) => `${p.name}: ${kotlinWire(p.type, types, paramPosition(p))}`).join(', ')

/** What the lines of Nitro write differently in the class JavaScript consumes. */
export interface KotlinNitro {
  /** The type of the listener JavaScript hands over for a value. */
  listener(name: string, type: string): string
  notify(listener: string, value: string): string
  /** A Kotlin function handed to JavaScript. */
  native(body: string): string
}

const NITRO_1: KotlinNitro = {
  listener: (name, type) => `Callback<(${name}: ${type}) -> Unit>`,
  notify: (listener, value) => `${listener}.callAndForget(${value})`,
  native: (body) => `Callback.native<() -> Unit> { ${body} }`,
}

/** One member of the class JavaScript consumes, for whoever provides it now. */
export function kotlinHostMember(contract: string, m: Member, types: Types, helpers: HelperSet, field: string, nitro: KotlinNitro = NITRO_1): string[] {
  const entry = (call: string) => `ContractCore.${call}(${helpers.facade}.${contract}, ${JSON.stringify(m.name)})`
  if (m.kind === 'value') {
    return [
      `override fun ${SPEC.valueGetter(m.name)}(): ${kotlinWire(m.type, types, 'result')} =`,
      `  ${kotlinConvert(m.type, `ContractCore.readFromJS(${field}.${m.name})`, 'toWire', helpers, 'result')}`,
      '',
      `override fun ${SPEC.valueListener(m.name)}(${SPEC.listenerParameter}: ${nitro.listener(m.name, kotlinWire(m.type, types, 'callbackParam'))}): ${SPEC.valueSubscription} {`,
      `  val subscription = ContractCore.listenFromJS(${field}.${m.name}) { value -> ${nitro.notify(SPEC.listenerParameter, kotlinConvert(m.type, 'value', 'toWire', helpers, 'callbackParam'))} }`,
      `  return ${SPEC.valueSubscription}(${nitro.native('subscription.remove()')})`,
      '}',
    ]
  }
  // Converted before the call leaves JavaScript's thread, the only one that may read a buffer of JavaScript.
  const names = m.parameters.map((p) => p.name)
  const args = m.parameters.map((p) => {
    const value = kotlinConvert(p.type, p.name, 'toFacade', helpers, paramPosition(p))
    return { name: value === p.name ? p.name : freeName(`${p.name}Arg`, names), value }
  })
  const prepared = args.flatMap(({ name, value }) => (value === name ? [] : [`val ${name} = ${value}`]))
  const call = `${names.includes(field) ? 'this.' : ''}${field}.${m.name}(${args.map(({ name }) => name).join(', ')})`
  const signature = `override fun ${m.name}(${wireParams(m.parameters, types)})`
  switch (m.kind) {
    case 'syncCall': {
      const answer = kotlinConvert(m.result, `${entry('fromJS')} { ${call} }`, 'toWire', helpers, 'result')
      const resultType = kotlinWire(m.result, types, 'result')
      return prepared.length === 0 ? [`${signature}: ${resultType} =`, `  ${answer}`] : [`${signature}: ${resultType} {`, ...indent(prepared), `  return ${answer}`, '}']
    }
    case 'promiseCall': {
      const resultType = m.result.kind === 'void' ? 'Unit' : kotlinWire(m.result, types, 'promiseResult')
      const body = m.result.kind === 'void' ? call : kotlinConvert(m.result, call, 'toWire', helpers, 'promiseResult')
      return [`${signature}: Promise<${resultType}> {`, ...indent(prepared), `  return Promise.async { ${body} }`, '}']
    }
    case 'voidCall':
      return [`${signature} {`, ...indent(prepared), `  ${entry('sendFromJS')} { ${call} }`, '}']
  }
}

/** A Promise member of React: `call` gives the promise, `value` converts what it settles with; empty when that is nothing. */
export const kotlinPromise = (m: Member, head: string, awaitJS: string, call: string, value: string): string[] => [
  `${m.name} = ${head}`,
  `  ${awaitJS} { answer ->`,
  `    ${call}`,
  value === '' ? '      .then { answer.resolve { } }' : `      .then { value -> answer.resolve { ${value} } }`,
  '      .catch(answer::reject)',
  '  }',
  '}',
]

/** One lambda of `<C>Functions` over a stored JS function of the provider struct, packing the generated structs. */
function jsFunction(contract: string, m: Member, types: Types, helpers: HelperSet, shape: ProvidedShape = {}): string[] {
  const facadeToken = `${helpers.facade}.${contract}`
  const enter = (call: string) => `ContractCore.${call}(js, ${facadeToken}, ${JSON.stringify(m.name)})`
  if (m.kind === 'value') {
    // With a value struct the getter returns it and the listener receives it: unpack `.value` (a field).
    const wire = shape.value ? shape.value.name : kotlinWire(m.type, types, 'callbackParam')
    const listenerType = `Callback<(${m.name}: ${wire}) -> Unit>`
    const read = shape.value
      ? kotlinConvert(m.type, `provider.${SPEC.valueGetter(m.name)}.callSync().${SPEC.resultField}`, 'toFacade', helpers, 'field')
      : kotlinConvert(m.type, `provider.${SPEC.valueGetter(m.name)}.callSync()`, 'toFacade', helpers, 'callbackResult')
    const update = shape.value ? kotlinConvert(m.type, `value.${SPEC.resultField}`, 'toFacade', helpers, 'field') : kotlinConvert(m.type, 'value', 'toFacade', helpers, 'callbackParam')
    return [
      `${m.name} = ContractCore.jsValue(`,
      '  js,',
      `  ${facadeToken},`,
      `  ${JSON.stringify(m.name)},`,
      `  read = { ${read} },`,
      '  subscribe = { onChange ->',
      `    val ${SPEC.listenerParameter}: ${listenerType} = Callback.native { value: ${wire} -> onChange(${update}) }`,
      `    val subscription = provider.${SPEC.valueListener(m.name)}.callSync(${SPEC.listenerParameter})`,
      `    val remove: () -> Unit = { subscription.${SPEC.valueSubscriptionRemove}.callAndForget() }`,
      '    remove',
      '  },',
      ')',
    ]
  }
  const names = closureNames(m)
  const wireArgs = shape.arguments
    ? `${shape.arguments.name}(${m.parameters.map((p, i) => kotlinConvert(p.type, names[i]!, 'toWire', helpers, fieldPosition(p))).join(', ')})`
    : m.parameters.map((p, i) => kotlinConvert(p.type, names[i]!, 'toWire', helpers, 'callbackParam')).join(', ')
  const head = names.length === 0 ? '{' : `{ ${names.join(', ')} ->`
  // With a result struct the stored function returns it: unpack `.value` (a field).
  const result = (t: TypeRef, call: string) => (shape.result ? kotlinConvert(t, `${call}.${SPEC.resultField}`, 'toFacade', helpers, 'field') : kotlinConvert(t, call, 'toFacade', helpers, 'callbackResult'))
  switch (m.kind) {
    case 'syncCall':
      return [`${m.name} = ${head}`, `  ${enter('callJS')} { ${result(m.result, `provider.${m.name}.callSync(${wireArgs})`)} }`, '}']
    case 'promiseCall':
      return kotlinPromise(m, head, enter('awaitJS'), `provider.${m.name}.callSync(${wireArgs})`, m.result.kind === 'void' ? '' : result(m.result, 'value'))
    case 'voidCall':
      return [`${m.name} = ${head}`, `  ${enter('sendToJS')} { provider.${m.name}.callSync(${wireArgs}) }`, '}']
  }
}

export function kotlinAdapterFile(contract: ContractModel, types: Types, header: string, names: ModuleNames, shapes: ReadonlyMap<string, ProvidedShape> = new Map()): string {
  const c = contract.name
  const hybrid = SPEC.implementation(SPEC.hostClass(c))
  const helpers = new HelperSet('kotlin', types, names.kotlin)
  const field = consumerField(contract)
  const members = contract.members.flatMap((m, i) => [...(i === 0 ? [] : ['']), ...kotlinHostMember(c, m, types, helpers, field)])
  const functionArgs = contract.members.flatMap((m, i) => {
    const block = jsFunction(c, m, types, helpers, shapes.get(m.name))
    if (i < contract.members.length - 1) block[block.length - 1] += ','
    return block
  })
  const p = SPEC.staticParameters
  const F = names.kotlin
  const helperLines = kotlinHelpers(helpers)
  const body = [
    `/** \`${c}\` as JS sees it: every call goes through \`${KOTLIN.consumer(c)}\`, so it reaches whoever provides \`${c}\` now. */`,
    `class ${hybrid} internal constructor(private val ${field}: ${F}.${KOTLIN.consumer(c)}) : ${hybrid}Spec() {`,
    ...indent(members),
    '',
    `  companion object : ${hybrid}Spec.Companion {`,
    `    /** \`${SPEC.registryClass}.${SPEC.consumeStatic(c)}\`: checks the JS hash, then returns an object that follows the provider. */`,
    `    fun consume(${p.hash}: String): ${hybrid} {`,
    `      ContractCore.checkConsume(${F}.${c}, ${p.hash})`,
    `      return ${hybrid}(${F}.${c}.consumer(ConsumerTarget.${KOTLIN.anyTarget}))`,
    '    }',
    '',
    `    /** \`${SPEC.registryClass}.${SPEC.provideStatic(c)}\`: wraps the stored JS functions and adds a line to the list. */`,
    `    fun provide(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c)}, ${p.scope}: String?, ${p.enabled}: Boolean): ${SPEC.implementation(SPEC.registrationClass)} {`,
    '      val js = ContractCore.scriptThread()',
    `      val functions = ${F}.${KOTLIN.functions(c)}(`,
    ...indent(functionArgs, '        '),
    '      )',
    `      return ${SPEC.implementation(SPEC.registrationClass)}(ContractCore.provideFromJS(${F}.${c}, ${p.hash}, functions, ${p.scope}, ${p.enabled}))`,
    '    }',
    '  }',
    '}',
    ...(helperLines.length > 0 ? ['', ...helperLines] : []),
    '',
  ]
  return kotlinFile(header, names, body.join('\n'))
}

/** An adapter file: `text` below the imports it needs, with `runtime` the names of the runtime only some files use. */
export function kotlinFile(header: string, names: ModuleNames, text: string, runtime: readonly string[] = []): string {
  const uses = (name: string, mark = name) => (text.includes(mark) ? [`com.margelo.nitro.core.${name}`] : [])
  const imports = [
    ...uses('ArrayBuffer'),
    ...uses('Callback'),
    ...uses('Promise'),
    ...uses('callAndForget', '.callAndForget('),
    ...uses('callAsync', '.callAsync('),
    ...uses('callSync', '.callSync('),
    ...['ConsumerTarget', 'ContractCore', KOTLIN.optIn, ...runtime].map((name) => `${KOTLIN.runtimePackage}.${name}`),
  ]
  return [header, `@file:OptIn(${KOTLIN.optIn}::class)`, '', `package ${names.kotlinCore}`, '', ...imports.map((name) => `import ${name}`), '', text].join('\n')
}

export function kotlinRegistryFile(contracts: readonly ContractModel[], header: string, names: ModuleNames): string {
  const p = SPEC.staticParameters
  const registration = SPEC.implementation(SPEC.registrationClass)
  const lines = [
    header,
    `@file:OptIn(${KOTLIN.optIn}::class)`,
    '',
    `package ${names.kotlinCore}`,
    '',
    'import com.margelo.nitro.core.Callback',
    'import com.margelo.nitro.core.Promise',
    'import com.margelo.nitro.core.callAndForget',
    `import ${KOTLIN.runtimePackage}.ContractCore`,
    `import ${KOTLIN.runtimePackage}.${KOTLIN.optIn}`,
    `import ${KOTLIN.runtimePackage}.Provision`,
    '',
    '/** The handle JS keeps for a provider it registered. */',
    `class ${registration} @${KOTLIN.optIn} constructor(private val provision: Provision) : ${registration}Spec() {`,
    `  override fun ${SPEC.registrationMethods.setEnabled}(enabled: Boolean) = ContractCore.setEnabled(provision, enabled)`,
    '',
    `  override fun ${SPEC.registrationMethods.withdraw}() = ContractCore.withdraw(provision)`,
    '',
    `  companion object : ${registration}Spec.Companion`,
    '}',
    '',
    '/** One static per contract; each delegates to the contract\'s adapter. */',
    `class ${SPEC.implementation(SPEC.registryClass)} : ${SPEC.implementation(SPEC.registryClass)}Spec() {`,
    `  companion object : ${SPEC.implementation(SPEC.registryClass)}Spec.Companion {`,
    ...KOTLIN.promiseClasses.map((line) => `    ${line}`),
    '',
    `    override fun ${SPEC.connectStatic}(drain: Callback<() -> Unit>, surfaceChanged: Callback<(id: String, isActive: Boolean) -> Unit>) =`,
    '      ContractCore.connect({ drain.callAndForget() }, { id, isActive -> surfaceChanged.callAndForget(id, isActive) })',
    '',
    `    override fun ${SPEC.drainStatic}() = ContractCore.drain()`,
  ]
  contracts.forEach((c) => {
    const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
    lines.push('')
    lines.push(
      `    override fun ${SPEC.consumeStatic(c.name)}(${p.hash}: String): ${hybrid}Spec = ${hybrid}.consume(${p.hash})`,
      '',
      `    override fun ${SPEC.provideStatic(c.name)}(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Boolean): ${registration}Spec =`,
      `      ${hybrid}.provide(${p.hash}, ${p.provider}, ${p.scope}, ${p.enabled})`,
    )
  })
  lines.push('  }', '}', '')
  return lines.join('\n')
}
