/**
 * The files that name Nitro, for Nitro 0.37: the line Expo Brownfield and React Native Brownfield build with, since both
 * use CocoaPods and Nitro 1.0 needs Swift Package Manager. What the app imports is the same on both lines.
 *
 * What differs from 1.0, and why the wire does too:
 * - A class is an interface, it has no static functions, and the one JavaScript creates is found by a name of its own.
 * - A synchronous callback is marked `Sync<…>` and must return something. In Swift nothing may leave it as an error:
 *   the process would stop. So its answer carries the failure as text, and a call without an answer returns it.
 * - A function that returns a Promise runs on a later turn, whatever its type says. So a synchronous one returns the
 *   Promise inside a struct, and calls keep their order.
 * - JavaScript cannot be handed a native listener, so it says that a value changed and native reads it.
 */
import type { ContractModel, Member, StructType, TypeRef } from '../model'
import type { ProvidedShape } from './filenames'
import { refusals037 } from './limits037'
import { KOTLIN, SPEC, SWIFT, type ModuleNames } from './names'
import type { NitroEmitters } from './nitro'
import { hostMemberLines, ownTypes, specImports, typeDeclaration } from './spec'
import { kotlinFile, kotlinHostMember, kotlinPromise, type KotlinNitro } from './kotlin'
import { closureNames, consumerField, swiftHostMember, type SwiftNitro } from './swift'
import { HelperSet, SpecTypes, kotlinConvert, kotlinHelpers, swiftConvert, swiftHelpers } from './types'
import { shapeStructs } from './wire'

const indent = (lines: readonly string[], by = '  ') => lines.map((l) => (l === '' ? '' : `${by}${l}`))
const ERROR = 'error'
const CHANGED = 'changed'
const p = SPEC.staticParameters

/** The class JavaScript creates by name. Names are one list for the whole app, so it carries the module's. */
const registryOf = (names: ModuleNames) => `${names.swift}Registry`

const optional = (t: TypeRef): TypeRef => (t.kind === 'optional' ? t : { kind: 'optional', type: t })

// ---------------------------------------------------------------------------------------------------------------
// Wire: every argument list and every answer is a struct of its own, so no file name grows with a signature.

function struct(name: string, m: Member, fields: { name: string; type: TypeRef; optional?: boolean }[]): StructType {
  return { kind: 'struct', name, location: m.location, fields: fields.map((f) => ({ name: f.name, type: f.type, questionToken: f.optional === true, location: m.location })) }
}

/** An answer that is either the value or the text of the failure. */
const answer = (name: string, m: Member, t: TypeRef) =>
  struct(name, m, [
    { name: SPEC.resultField, type: optional(t), optional: true },
    { name: ERROR, type: { kind: 'optional', type: { kind: 'string' } }, optional: true },
  ])

function shapeOf(contract: string, m: Member): ProvidedShape {
  if (m.kind === 'value') return { value: answer(SPEC.valueStruct(contract, m.name), m, m.type) }
  const shape: ProvidedShape = {}
  if (m.parameters.length > 0) {
    shape.arguments = { kind: 'struct', name: SPEC.argumentStruct(contract, m.name), location: m.location, fields: m.parameters.map((x) => ({ name: x.name, type: x.type, questionToken: x.questionToken, location: x.location })) }
  }
  if (m.kind === 'syncCall') shape.result = answer(SPEC.resultStruct(contract, m.name), m, m.result)
  if (m.kind === 'promiseCall' && m.result.kind !== 'void') shape.result = struct(SPEC.resultStruct(contract, m.name), m, [{ name: SPEC.resultField, type: m.result }])
  return shape
}

// ---------------------------------------------------------------------------------------------------------------
// Specs

const HYBRID = "HybridObject<{ ios: 'swift'; android: 'kotlin' }>"

function providerField(contract: string, m: Member, shape: ProvidedShape): string {
  if (m.kind === 'value') return `${SPEC.valueGetter(m.name)}: Sync<() => ${shape.value!.name}>`
  const args = shape.arguments === undefined ? '' : `${SPEC.argumentParameter}: ${shape.arguments.name}`
  switch (m.kind) {
    case 'syncCall':
      return `${m.name}: Sync<(${args}) => ${shape.result!.name}>`
    case 'promiseCall':
      return `${m.name}: Sync<(${args}) => ${SPEC.promiseStruct(contract, m.name)}>`
    case 'voidCall':
      return `${m.name}: Sync<(${args}) => string | undefined>`
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Swift

const swift: SwiftNitro = {
  promise: (type) => `Promise<${type}>`,
  listener: (name, type) => `@escaping (_ ${name}: ${type}) -> Void`,
  notify: (listener, value) => `${listener}(${value})`,
  native: (body) => `{ ${body} }`,
}

/** The expression that takes an answer apart, converted: the value, or its failure thrown. */
function swiftAnswer(t: TypeRef, helpers: HelperSet): string[] {
  const value = swiftConvert(optional(t), `answer.${SPEC.resultField}`, 'toFacade', helpers)
  if (t.kind === 'optional') return [`try ContractCore.check(answer.${ERROR})`, `return ${value}`]
  return [`return try ContractCore.unwrap(${value}, error: answer.${ERROR})`]
}

function swiftFunction(contract: string, m: Member, helpers: HelperSet, shape: ProvidedShape): string[] {
  const token = `${helpers.facade}.${contract}.self`
  const enter = (call: string) => `ContractCore.${call}(js, ${token}, member: ${JSON.stringify(m.name)}`
  if (m.kind === 'value') {
    return [`${m.name}: ${enter('jsValue')}, changes: changes) {`, `  let answer = provider.${SPEC.valueGetter(m.name)}()`, ...indent(swiftAnswer(m.type, helpers)), '}']
  }
  const names = closureNames(m)
  const head = names.length === 0 ? '{' : `{ ${names.join(', ')} in`
  const args = shape.arguments === undefined ? '' : `${shape.arguments.name}(${m.parameters.map((x, i) => `${x.name}: ${swiftConvert(x.type, names[i]!, 'toWire', helpers)}`).join(', ')})`
  const call = `provider.${m.name}(${args})`
  switch (m.kind) {
    case 'syncCall':
      return [`${m.name}: ${head}`, `  try ${enter('callJS')}) {`, `    let answer = ${call}`, ...indent(swiftAnswer(m.result, helpers), '    '), '  }', '}']
    case 'voidCall':
      return [`${m.name}: ${head}`, `  try ${enter('sendToJS')}) { try ContractCore.check(${call}) }`, '}']
    case 'promiseCall':
      return [
        `${m.name}: ${head}`,
        `  try await ${enter('awaitJS')}) { answer in`,
        `    let promise = ${call}.${SPEC.promiseField}`,
        m.result.kind === 'void' ? '    promise.then { answer.resolve {} }' : `    promise.then { value in answer.resolve { ${swiftConvert(m.result, `value.${SPEC.resultField}`, 'toFacade', helpers)} } }`,
        '    promise.catch { error in answer.reject(error) }',
        '  }',
        '}',
      ]
  }
}

const swiftImports = (names: ModuleNames | undefined) => ['import NitroModules', `@_spi(Generated) import ${SWIFT.runtimeModule}`, ...(names ? [`import ${names.swift}`] : [])]

// ---------------------------------------------------------------------------------------------------------------
// Kotlin

const kotlin: KotlinNitro = {
  listener: (name, type) => `(${name}: ${type}) -> Unit`,
  notify: (listener, value) => `${listener}(${value})`,
  native: (body) => `{ ${body} }`,
}

function kotlinAnswer(t: TypeRef, helpers: HelperSet): string[] {
  const value = kotlinConvert(optional(t), `answer.${SPEC.resultField}`, 'toFacade', helpers, true)
  if (t.kind === 'optional') return [`ContractCore.check(answer.${ERROR})`, value]
  return [`ContractCore.unwrap(${value}, answer.${ERROR})`]
}

function kotlinFunction(contract: string, m: Member, helpers: HelperSet, shape: ProvidedShape): string[] {
  const token = `${helpers.facade}.${contract}`
  const enter = (call: string) => `ContractCore.${call}(js, ${token}, ${JSON.stringify(m.name)}`
  if (m.kind === 'value') {
    return [`${m.name} = ${enter('jsValue')}, changes) {`, `  val answer = provider.${SPEC.valueGetter(m.name)}()`, ...indent(kotlinAnswer(m.type, helpers)), '}']
  }
  const names = closureNames(m)
  const head = names.length === 0 ? '{' : `{ ${names.join(', ')} ->`
  const args = shape.arguments === undefined ? '' : `${shape.arguments.name}(${m.parameters.map((x, i) => kotlinConvert(x.type, names[i]!, 'toWire', helpers, true)).join(', ')})`
  const call = `provider.${m.name}(${args})`
  switch (m.kind) {
    case 'syncCall':
      return [`${m.name} = ${head}`, `  ${enter('callJS')}) {`, `    val answer = ${call}`, ...indent(kotlinAnswer(m.result, helpers), '    '), '  }', '}']
    case 'voidCall':
      return [`${m.name} = ${head}`, `  ${enter('sendToJS')}) { ContractCore.check(${call}) }`, '}']
    case 'promiseCall':
      return kotlinPromise(m, head, `${enter('awaitJS')})`, `${call}.${SPEC.promiseField}`, m.result.kind === 'void' ? '' : kotlinConvert(m.result, `value.${SPEC.resultField}`, 'toFacade', helpers, true))
  }
}

/** One argument per member; every block but the last ends with a comma. */
const list = (blocks: string[][]) => blocks.flatMap((block, i) => (i < blocks.length - 1 ? [...block.slice(0, -1), `${block.at(-1)},`] : block))

const hasValues = (c: ContractModel) => c.members.some((m) => m.kind === 'value')

// ---------------------------------------------------------------------------------------------------------------

export const nitro037: NitroEmitters = {
  refusals: refusals037,

  registryClass: registryOf,

  shapes: (contracts) => new Map(contracts.map((c) => [c.name, new Map(c.members.map((m) => [m.name, shapeOf(c.name, m)]))])),

  config: (names) => {
    const implementationClassName = SPEC.implementation(registryOf(names))
    return {
      cxxNamespace: [names.namespace],
      ios: { iosModuleName: names.core },
      android: { androidNamespace: [names.namespace], androidCxxLibName: names.core },
      autolinking: { [registryOf(names)]: { ios: { language: 'swift', implementationClassName }, android: { language: 'kotlin', implementationClassName } } },
      ignorePaths: ['**/node_modules'],
    }
  },

  contractSpec: (c, source, ctx) => {
    const spec = new SpecTypes(ctx.types)
    const own = ownTypes(c, ctx).flatMap((t) => [...typeDeclaration(t, spec), ''])
    const generated = shapeStructs(ctx.shapes).flatMap((t) => [...typeDeclaration(t, spec), ''])
    const host = c.members.flatMap((m) => hostMemberLines(m, spec))
    const shapes = [...ctx.shapes.values()]
    return [
      ctx.header(source),
      ...specImports(c, ctx, (kinds) => `import type { ${['HybridObject', 'Sync', ...kinds].join(', ')} } from '${ctx.nitro}'`),
      '',
      ...own,
      ...spec.declarations().flatMap((line) => [line, '']),
      ...generated,
      ...c.members.flatMap((m, i) => (m.kind === 'promiseCall' ? [`export type ${SPEC.promiseStruct(c.name, m.name)} = {`, `  ${SPEC.promiseField}: Promise<${shapes[i]!.result?.name ?? 'void'}>`, '}', ''] : [])),
      `/** \`${c.name}\`, for JavaScript: every call goes to whoever provides it. */`,
      `export interface ${SPEC.hostClass(c.name)} extends ${HYBRID} {`,
      ...indent(host),
      '}',
      '',
      `/** The functions a React provider of \`${c.name}\` hands to native. */`,
      `export type ${SPEC.providerStruct(c.name)} = {`,
      ...indent(c.members.map((m, i) => providerField(c.name, m, shapes[i]!))),
      '}',
      '',
    ].join('\n')
  },

  registrySpec: (contracts, header, nitro, names) =>
    [
      header,
      `import type { HybridObject } from '${nitro}'`,
      ...contracts.map((c) => `import type { ${SPEC.hostClass(c.name)}, ${SPEC.providerStruct(c.name)} } from './${SPEC.specFile(c.name).replace(/\.ts$/, '')}'`),
      '',
      '/** Returned by every value listener: `remove()` stops the notifications. */',
      `export type ${SPEC.valueSubscription} = {`,
      `  ${SPEC.valueSubscriptionRemove}: () => void`,
      '}',
      '',
      '/** The handle of a provider registered from JS. */',
      `export interface ${SPEC.registrationClass} extends ${HYBRID} {`,
      `  ${SPEC.registrationMethods.setEnabled}(enabled: boolean): void`,
      `  ${SPEC.registrationMethods.withdraw}(): void`,
      '  /** Native reads the value `member` again. */',
      `  ${CHANGED}(member: string): void`,
      '}',
      '',
      '/** Consumes and provides each contract from JS; each call carries the JS hash. */',
      `export interface ${registryOf(names)} extends ${HYBRID} {`,
      `  ${SPEC.connectStatic}(drain: () => void, surfaceChanged: (id: string, isActive: boolean) => void): void`,
      `  ${SPEC.drainStatic}(): void`,
      ...contracts.flatMap((c) => [
        `  ${SPEC.consumeStatic(c.name)}(${p.hash}: string): ${SPEC.hostClass(c.name)}`,
        `  ${SPEC.provideStatic(c.name)}(${p.hash}: string, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: string | undefined, ${p.enabled}: boolean): ${SPEC.registrationClass}`,
      ]),
      '}',
      '',
    ].join('\n'),

  registryModule: (spec, nitro, names) => ({
    js: [
      `import { NitroModules } from '${nitro}'`,
      '',
      'let instance',
      `export const registry = () => (instance ??= NitroModules.createHybridObject('${registryOf(names)}'))`,
      '',
      "const text = (error) => String(error?.message ?? error)",
      '',
      '/** A synchronous answer, or its failure as text: an error cannot cross on this line of Nitro. */',
      `export const answer = (call) => { try { return { ${SPEC.resultField}: call() } } catch (error) { return { ${ERROR}: text(error) } } }`,
      '/** The failure of a call without an answer, as text. */',
      'export const refusal = (call) => { try { call() } catch (error) { return text(error) } }',
    ],
    types: [
      `import type { ${registryOf(names)} } from '${spec}'`,
      '',
      `export declare function registry(): ${registryOf(names)}`,
      `export declare function answer<T>(call: () => T): { ${SPEC.resultField}?: T; ${ERROR}?: string }`,
      'export declare function refusal(call: () => void): string | undefined',
    ],
    imports: ['answer as $answer', 'refusal as $refusal', 'registry as $registry'],
  }),

  provide: (c, shapes) => {
    const a = SPEC.argumentParameter
    const { provider } = p
    // The functions keep the contract's own parameters. Their types are the spec's, whose integers are Nitro's.
    const field = (owner: StructType, name: string) => `$${c.name}.${owner.name}['${name}']`
    const types = c.members.flatMap((m) => {
      const shape = shapes.get(m.name)!
      if (m.kind === 'value') {
        return [`${SPEC.valueGetter(m.name)}: () => ${field(shape.value!, SPEC.resultField)}`, `${SPEC.valueListener(m.name)}: (${SPEC.listenerParameter}: () => void) => unknown`]
      }
      const parameters = m.parameters.map((x) => `${x.name}${x.questionToken ? '?' : ''}: ${field(shape.arguments!, x.name)}`).join(', ')
      const result = shape.result === undefined ? 'void' : field(shape.result, SPEC.resultField)
      return [`${m.name}: (${parameters}) => ${m.kind === 'promiseCall' ? `Promise<${result}>` : result}`]
    })
    const functions = c.members.map((m) => {
      if (m.kind === 'value') return `${SPEC.valueGetter(m.name)}: () => $answer(() => ${provider}.${SPEC.valueGetter(m.name)}()),`
      const head = m.parameters.length === 0 ? '()' : `(${a})`
      const call = `${provider}.${m.name}(${m.parameters.map((x) => `${a}.${x.name}`).join(', ')})`
      switch (m.kind) {
        case 'syncCall':
          return `${m.name}: ${head} => $answer(() => ${call}),`
        case 'voidCall':
          return `${m.name}: ${head} => $refusal(() => ${call}),`
        case 'promiseCall':
          return `${m.name}: ${head} => ({ ${SPEC.promiseField}: (async () => ${shapes.get(m.name)?.result === undefined ? `{ await ${call} }` : `({ ${SPEC.resultField}: await ${call} })`})() }),`
      }
    })
    const values = c.members.filter((m) => m.kind === 'value')
    return {
      functions: ['{', ...indent(types), '}'].join('\n'),
      body: [
        `const registration = $registry().${SPEC.provideStatic(c.name)}(${p.hash}, {`,
        ...indent(functions),
        `}, ${p.scope}, ${p.enabled})`,
        ...values.map((m) => `${provider}.${SPEC.valueListener(m.name)}(() => registration.${CHANGED}('${m.name}'))`),
        'return registration',
      ],
    }
  },

  swiftAdapter: (c, types, header, names, shapes) => {
    const F = names.swift
    const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
    const helpers = new HelperSet('swift', types, F)
    const field = consumerField(c)
    const members = c.members.flatMap((m, i) => [...(i === 0 ? [] : ['']), ...swiftHostMember(m, types, helpers, `${F}.${c.name}.self`, field, swift)])
    const functions = list(c.members.map((m) => swiftFunction(c.name, m, helpers, shapes.get(m.name)!)))
    const helperLines = swiftHelpers(helpers)
    return [
      header,
      ...swiftImports(names),
      '',
      `/// \`${c.name}\` as JS sees it: every call goes through \`${F}.${SWIFT.consumer(c.name)}\`, so it reaches whoever provides \`${c.name}\` now.`,
      `final class ${hybrid}: ${hybrid}Spec {`,
      `  private let ${field}: ${F}.${SWIFT.consumer(c.name)}`,
      '',
      `  init(consumer: ${F}.${SWIFT.consumer(c.name)}) {`,
      `    self.${field} = consumer`,
      '    super.init()',
      '  }',
      '',
      ...indent(members),
      '',
      '  /// Checks the JS hash, then returns an object that follows the provider.',
      `  static func consume(${p.hash}: String) throws -> ${hybrid} {`,
      `    try ContractCore.checkConsume(${F}.${c.name}.self, bundleHash: ${p.hash})`,
      `    return ${hybrid}(consumer: ${F}.${c.name}.consumer(.${SWIFT.anyTarget}))`,
      '  }',
      '',
      '  /// Wraps the stored JS functions and adds a line to the list.',
      `  static func provide(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Bool) throws -> ${SPEC.implementation(SPEC.registrationClass)} {`,
      '    let js = ContractCore.scriptThread()',
      ...(hasValues(c) ? ['    let changes = ValueChanges()'] : []),
      `    let functions = ${F}.${SWIFT.functions(c.name)}(`,
      ...indent(functions, '      '),
      '    )',
      `    let provision = try ContractCore.provideFromJS(${F}.${c.name}.self, bundleHash: ${p.hash}, functions: functions, scope: ${p.scope}, enabled: ${p.enabled})`,
      `    return ${SPEC.implementation(SPEC.registrationClass)}(provision: provision, changes: ${hasValues(c) ? 'changes' : 'nil'})`,
      '  }',
      '}',
      ...(helperLines.length > 0 ? ['', ...helperLines] : []),
      '',
    ].join('\n')
  },

  swiftRegistry: (contracts, header, names) => {
    const registration = SPEC.implementation(SPEC.registrationClass)
    const registry = SPEC.implementation(registryOf(names))
    return [
      header,
      ...swiftImports(undefined),
      '',
      '/// The handle JS keeps for a provider it registered.',
      `final class ${registration}: ${registration}Spec {`,
      `  private let provision: ${SWIFT.runtimeModule}.Provision`,
      '  private let changes: ValueChanges?',
      '',
      `  init(provision: ${SWIFT.runtimeModule}.Provision, changes: ValueChanges?) {`,
      '    self.provision = provision',
      '    self.changes = changes',
      '    super.init()',
      '  }',
      '',
      `  func ${SPEC.registrationMethods.setEnabled}(enabled: Bool) throws { try ContractCore.setEnabled(provision, enabled) }`,
      `  func ${SPEC.registrationMethods.withdraw}() throws { try ContractCore.withdraw(provision) }`,
      `  func ${CHANGED}(member: String) throws { changes?.${CHANGED}(member) }`,
      '}',
      '',
      '/// What JavaScript creates first. Each function delegates to the contract\'s adapter.',
      `final class ${registry}: ${registry}Spec {`,
      `  func ${SPEC.connectStatic}(drain: @escaping () -> Void, surfaceChanged: @escaping (_ id: String, _ isActive: Bool) -> Void) throws {`,
      '    ContractCore.connect(wake: drain, surfaceChanged: { id, isActive in surfaceChanged(id, isActive) })',
      '  }',
      '',
      `  func ${SPEC.drainStatic}() throws { ContractCore.drain() }`,
      ...contracts.flatMap((c) => {
        const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
        return [
          '',
          `  func ${SPEC.consumeStatic(c.name)}(${p.hash}: String) throws -> (any ${hybrid}Spec) { try ${hybrid}.consume(${p.hash}: ${p.hash}) }`,
          '',
          `  func ${SPEC.provideStatic(c.name)}(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Bool) throws -> (any ${registration}Spec) {`,
          `    try ${hybrid}.provide(${p.hash}: ${p.hash}, ${p.provider}: ${p.provider}, ${p.scope}: ${p.scope}, ${p.enabled}: ${p.enabled})`,
          '  }',
        ]
      }),
      '}',
      '',
    ].join('\n')
  },

  kotlinAdapter: (c, types, header, names, shapes) => {
    const F = names.kotlin
    const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
    const helpers = new HelperSet('kotlin', types, F)
    const field = consumerField(c)
    const members = c.members.flatMap((m, i) => [...(i === 0 ? [] : ['']), ...kotlinHostMember(c.name, m, types, helpers, field, kotlin)])
    const functions = list(c.members.map((m) => kotlinFunction(c.name, m, helpers, shapes.get(m.name)!)))
    const helperLines = kotlinHelpers(helpers)
    const text = [
      `/** \`${c.name}\` as JS sees it: every call goes through \`${KOTLIN.consumer(c.name)}\`, so it reaches whoever provides \`${c.name}\` now. */`,
      `class ${hybrid} internal constructor(private val ${field}: ${F}.${KOTLIN.consumer(c.name)}) : ${hybrid}Spec() {`,
      ...indent(members),
      '',
      '  companion object {',
      '    /** Checks the JS hash, then returns an object that follows the provider. */',
      `    fun consume(${p.hash}: String): ${hybrid} {`,
      `      ContractCore.checkConsume(${F}.${c.name}, ${p.hash})`,
      `      return ${hybrid}(${F}.${c.name}.consumer(ConsumerTarget.${KOTLIN.anyTarget}))`,
      '    }',
      '',
      '    /** Wraps the stored JS functions and adds a line to the list. */',
      `    fun provide(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Boolean): ${SPEC.implementation(SPEC.registrationClass)} {`,
      '      val js = ContractCore.scriptThread()',
      ...(hasValues(c) ? ['      val changes = ValueChanges()'] : []),
      `      val functions = ${F}.${KOTLIN.functions(c.name)}(`,
      ...indent(functions, '        '),
      '      )',
      `      return ${SPEC.implementation(SPEC.registrationClass)}(ContractCore.provideFromJS(${F}.${c.name}, ${p.hash}, functions, ${p.scope}, ${p.enabled}), ${hasValues(c) ? 'changes' : 'null'})`,
      '    }',
      '  }',
      '}',
      ...(helperLines.length > 0 ? ['', ...helperLines] : []),
      '',
    ].join('\n')
    return kotlinFile(header, names, text, hasValues(c) ? ['ValueChanges'] : [])
  },

  kotlinRegistry: (contracts, header, names) => {
    const registration = SPEC.implementation(SPEC.registrationClass)
    const registry = SPEC.implementation(registryOf(names))
    return [
      header,
      `@file:OptIn(${KOTLIN.optIn}::class)`,
      '',
      `package ${names.kotlinCore}`,
      '',
      'import com.margelo.nitro.core.Promise',
      ...['ContractCore', KOTLIN.optIn, 'Provision', 'ValueChanges'].map((name) => `import ${KOTLIN.runtimePackage}.${name}`),
      '',
      '/** The handle JS keeps for a provider it registered. */',
      `class ${registration} @${KOTLIN.optIn} constructor(private val provision: Provision, private val changes: ValueChanges?) : ${registration}Spec() {`,
      `  override fun ${SPEC.registrationMethods.setEnabled}(enabled: Boolean) = ContractCore.setEnabled(provision, enabled)`,
      '',
      `  override fun ${SPEC.registrationMethods.withdraw}() = ContractCore.withdraw(provision)`,
      '',
      `  override fun ${CHANGED}(member: String) = changes?.${CHANGED}(member) ?: Unit`,
      '}',
      '',
      '/** What JavaScript creates first. Each function delegates to the contract\'s adapter. */',
      `class ${registry} : ${registry}Spec() {`,
      ...indent(KOTLIN.promiseClasses),
      '',
      `  override fun ${SPEC.connectStatic}(drain: () -> Unit, surfaceChanged: (id: String, isActive: Boolean) -> Unit) =`,
      '    ContractCore.connect(drain, surfaceChanged)',
      '',
      `  override fun ${SPEC.drainStatic}() = ContractCore.drain()`,
      ...contracts.flatMap((c) => {
        const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
        return [
          '',
          `  override fun ${SPEC.consumeStatic(c.name)}(${p.hash}: String): ${hybrid}Spec = ${hybrid}.consume(${p.hash})`,
          '',
          `  override fun ${SPEC.provideStatic(c.name)}(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Boolean): ${registration}Spec =`,
          `    ${hybrid}.provide(${p.hash}, ${p.provider}, ${p.scope}, ${p.enabled})`,
        ]
      }),
      '}',
      '',
    ].join('\n')
  },
}
