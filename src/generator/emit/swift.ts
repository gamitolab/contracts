/**
 * Swift output. Per contract: the app-facing file (facade module: token, value types, provider protocol, consumer,
 * the closures of a React line) and the adapter file (core module: the hybrid object JS consumes, the conversion of
 * stored JS functions into facade closures, the consume and provide statics). Per module: the registry class and
 * the registration handle. The app-facing file names no Nitro or C++ type.
 */
import type { ContractModel, Member, NamedType, Parameter, TypeRef } from '../model'
import { SPEC, SWIFT, freeName, swiftEnumCaseName as swiftCase, type ModuleNames } from './names'
import type { ProvidedShape } from './wire'
import { HelperSet, fieldPosition, paramPosition, swiftCanThrow, swiftConvert, swiftFacade, swiftHelpers, swiftWire, type Types } from './types'

const indent = (lines: readonly string[], by = '  ') => lines.map((l) => (l === '' ? '' : `${by}${l}`))

const facadeParams = (parameters: readonly Parameter[]) => parameters.map((p) => `${p.name}: ${swiftFacade(p.type)}`).join(', ')
const closureTypes = (parameters: readonly Parameter[]) => parameters.map((p) => swiftFacade(p.type)).join(', ')

const reachesData = (t: TypeRef, types: Types, seen = new Set<string>()): boolean => {
  switch (t.kind) {
    case 'optional':
      return reachesData(t.type, types, seen)
    case 'array':
      return reachesData(t.element, types, seen)
    case 'record':
      return reachesData(t.value, types, seen)
    case 'named': {
      if (seen.has(t.name)) return false
      seen.add(t.name)
      const type = types.get(t.name)!
      if (type.kind === 'struct') return type.fields.some((f) => reachesData(f.type, types, seen))
      if (type.kind === 'union') return type.cases.some((c) => reachesData(c, types, seen))
      return false
    }
    default:
      return t.kind === 'arrayBuffer'
  }
}

function facadeType(type: NamedType): string[] {
  switch (type.kind) {
    case 'struct':
      return [
        `public struct ${type.name}: Sendable, Equatable {`,
        ...indent(type.fields.map((f) => `public var ${f.name}: ${swiftFacade(f.type)}`)),
        '',
        `  public init(${type.fields.map((f) => `${f.name}: ${swiftFacade(f.type)}`).join(', ')}) {`,
        ...indent(type.fields.map((f) => `self.${f.name} = ${f.name}`), '    '),
        '  }',
        '}',
      ]
    case 'stringEnum':
      return [
        `@frozen public enum ${type.name}: String, Sendable, Equatable, CaseIterable {`,
        ...indent(type.values.map((v) => `case \`${swiftCase(v)}\` = ${JSON.stringify(v)}`)),
        '}',
      ]
    case 'numericEnum':
      return [`@frozen public enum ${type.name}: Int32, Sendable, Equatable, CaseIterable {`, ...indent(type.members.map((m) => `case \`${swiftCase(m.name)}\` = ${m.value}`)), '}']
    case 'union':
      return [
        `@frozen public enum ${type.name}: Sendable, Equatable {`,
        ...indent(
          type.cases.map((c) => {
            if (c.kind === 'optional' || c.kind === 'array' || c.kind === 'record' || c.kind === 'named') throw new Error('internal: union case')
            return `case ${SWIFT.unionCase[c.kind]}(${swiftFacade(c)})`
          }),
        ),
        '}',
      ]
  }
}

function providerRequirement(m: Member): string[] {
  switch (m.kind) {
    case 'syncCall':
      return [`func ${m.name}(${facadeParams(m.parameters)}) -> ${swiftFacade(m.result)}`]
    case 'promiseCall':
      return [`func ${m.name}(${facadeParams(m.parameters)}) async throws${m.result.kind === 'void' ? '' : ` -> ${swiftFacade(m.result)}`}`]
    case 'voidCall':
      return [`func ${m.name}(${facadeParams(m.parameters)})`]
    case 'value':
      return [`var ${m.name}: ProvidedValue<${swiftFacade(m.type)}> { get }`]
  }
}

function functionField(m: Member): string {
  const args = m.kind === 'value' ? '' : closureTypes(m.parameters)
  switch (m.kind) {
    case 'syncCall':
      return `package let ${m.name}: @MainActor (${args}) throws -> ${swiftFacade(m.result)}`
    case 'promiseCall':
      return `package let ${m.name}: @Sendable (${args}) async throws -> ${m.result.kind === 'void' ? 'Void' : swiftFacade(m.result)}`
    case 'voidCall':
      return `package let ${m.name}: @Sendable (${args}) throws -> Void`
    case 'value':
      return `package let ${m.name}: JSValueSource<${swiftFacade(m.type)}>`
  }
}

function functionFieldType(m: Member): string {
  return functionField(m).replace(/^package let \w+: /, '')
}

function consumerMember(contract: string, m: Member, target: string): string[] {
  const args = (m.kind === 'value' ? [] : m.parameters).map((p) => p.name)
  const hostArgs = (m.kind === 'value' ? [] : m.parameters).map((p) => `${p.name}: ${p.name}`).join(', ')
  const call = (kind: string) => `ContractCall.${kind}(${contract}.self, member: ${JSON.stringify(m.name)}, ${args.includes(target) ? 'self.' : ''}${target},`
  switch (m.kind) {
    case 'syncCall':
      return [
        `public func ${m.name}(${facadeParams(m.parameters)}) throws -> ${swiftFacade(m.result)} {`,
        `  try ${call('sync')}`,
        `    host: { $0.${m.name}(${hostArgs}) },`,
        `    js: { try $0.${m.name}(${args.join(', ')}) })`,
        '}',
      ]
    case 'promiseCall':
      return [
        `public func ${m.name}(${facadeParams(m.parameters)}) async throws${m.result.kind === 'void' ? '' : ` -> ${swiftFacade(m.result)}`} {`,
        `  try await ${call('promise')}`,
        `    host: { try await $0.${m.name}(${hostArgs}) },`,
        `    js: { try await $0.${m.name}(${args.join(', ')}) })`,
        '}',
      ]
    case 'voidCall':
      return [
        `public func ${m.name}(${facadeParams(m.parameters)}) throws {`,
        `  try ${call('void')}`,
        `    host: { $0.${m.name}(${hostArgs}) },`,
        `    js: { try $0.${m.name}(${args.join(', ')}) })`,
        '}',
      ]
    case 'value':
      return [
        `public nonisolated var ${m.name}: ConsumedValue<${swiftFacade(m.type)}> {`,
        `  ${call('value')}`,
        `    host: { $0.${m.name} },`,
        `    js: { $0.${m.name} })`,
        '}',
      ]
  }
}

export function swiftFacadeFile(contract: ContractModel, hash: string, ownTypes: readonly NamedType[], types: Types, header: string): string {
  const c = contract.name
  const target = freeName('target', contract.members.map((m) => m.name))
  const usesData = ownTypes.some((t) => reachesData({ kind: 'named', name: t.name }, types)) || contract.members.some((m) => (m.kind === 'value' ? reachesData(m.type, types) : m.parameters.some((p) => reachesData(p.type, types)) || (m.kind === 'syncCall' && reachesData(m.result, types)) || (m.kind === 'promiseCall' && m.result.kind !== 'void' && reachesData(m.result, types))))
  const lines = [header]
  if (usesData) lines.push('import Foundation')
  lines.push(`import ${SWIFT.runtimeModule}`)
  lines.push(
    '',
    `/// The \`${c}\` contract. Pass \`${c}.self\` to \`${SWIFT.entryPoint}.provide\` and \`${SWIFT.entryPoint}.consume\`.`,
    `public enum ${c}: ${SWIFT.contractProtocol} {`,
    `  public typealias Provider = any ${SWIFT.providerProtocol(c)}`,
    `  public typealias Consumer = ${SWIFT.consumer(c)}`,
    `  public typealias Functions = ${SWIFT.functions(c)}`,
    `  public static let name = ${JSON.stringify(c)}`,
    `  public static let hash = ${JSON.stringify(hash)}`,
    `  public static func consumer(_ target: ConsumerTarget) -> ${SWIFT.consumer(c)} { ${SWIFT.consumer(c)}(target) }`,
    '}',
  )
  for (const t of ownTypes) lines.push('', ...facadeType(t))
  lines.push(
    '',
    `/// What the host implements to provide \`${c}\`. Sync members run on the main thread while JavaScript waits.`,
    '@MainActor',
    `public protocol ${SWIFT.providerProtocol(c)}: AnyObject {`,
    ...indent(contract.members.flatMap(providerRequirement)),
    '}',
    '',
    `/// What \`${SWIFT.entryPoint}.consume(${c}.self)\` returns. Each call goes to whoever provides \`${c}\` when it is made.`,
    '@MainActor',
    `public struct ${SWIFT.consumer(c)}: Sendable {`,
    `  private let ${target}: ConsumerTarget`,
    '',
    '  nonisolated init(_ target: ConsumerTarget) {',
    `    self.${target} = target`,
    '  }',
  )
  for (const m of contract.members) lines.push('', ...indent(consumerMember(c, m, target)))
  lines.push(
    '}',
    '',
    `/// The functions of \`${c}\` provided from JavaScript, as closures. Built by the library; not for app code.`,
    `public struct ${SWIFT.functions(c)}: Sendable {`,
    ...indent(contract.members.map(functionField)),
    '',
    `  package init(${contract.members.map((m) => `${m.name}: ${m.kind === 'value' ? functionFieldType(m) : `@escaping ${functionFieldType(m)}`}`).join(', ')}) {`,
    ...indent(contract.members.map((m) => `self.${m.name} = ${m.name}`), '    '),
    '  }',
    '}',
    '',
  )
  return lines.join('\n')
}

// ---------------------------------------------------------------------------------------------------------------
// Adapter (core module)

const wireParams = (parameters: readonly Parameter[], types: Types) => parameters.map((p) => `${p.name}: ${swiftWire(p.type, types, paramPosition(p))}`).join(', ')

/** What the lines of Nitro write differently in the class JavaScript consumes. */
export interface SwiftNitro {
  promise(type: string): string
  /** The type of the listener JavaScript hands over for a value. */
  listener(name: string, type: string): string
  notify(listener: string, value: string): string
  /** A Swift closure handed to JavaScript. */
  native(body: string): string
}

const NITRO_1: SwiftNitro = {
  promise: (type) => `any Promise<${type}>`,
  listener: (_name, type) => `any Callback<(${type}), Void>`,
  notify: (listener, value) => `${listener}.callAndForget(${value})`,
  native: (body) => `.native { ${body} }`,
}

/** The property of the class JavaScript consumes that holds the app's consumer. */
export const consumerField = (contract: ContractModel) => freeName('consumer', contract.members.map((m) => m.name))

/** One member of the class JavaScript consumes, for whoever provides it now. */
export function swiftHostMember(m: Member, types: Types, helpers: HelperSet, contractRef: string, field: string, nitro: SwiftNitro = NITRO_1): string[] {
  const entry = (call: string) => `ContractCore.${call}(${contractRef}, member: ${JSON.stringify(m.name)})`
  if (m.kind === 'value') {
    const toWire = swiftConvert(m.type, 'value', 'toWire', helpers, 'callbackParam')
    return [
      `func ${SPEC.valueGetter(m.name)}() throws -> ${swiftWire(m.type, types, 'result')} {`,
      `  let value = try ContractCore.readFromJS(${field}.${m.name})`,
      `  return ${swiftConvert(m.type, 'value', 'toWire', helpers, 'result')}`,
      '}',
      '',
      `func ${SPEC.valueListener(m.name)}(${SPEC.listenerParameter}: ${nitro.listener(m.name, swiftWire(m.type, types, 'callbackParam'))}) throws -> ${SPEC.valueSubscription} {`,
      `  let subscription = try ContractCore.listenFromJS(${field}.${m.name}) { value in`,
      // A failed conversion (an ArrayBuffer that cannot be allocated) drops that one update; `try?` would also
      // drop an update to nil, so the value is unwrapped with do/catch.
      ...(swiftCanThrow(m.type, types)
        ? [`    do { let wire = ${toWire}; ${nitro.notify(SPEC.listenerParameter, 'wire')} } catch {}`]
        : [`    ${nitro.notify(SPEC.listenerParameter, toWire)}`]),
      '  }',
      `  return ${SPEC.valueSubscription}(${SPEC.valueSubscriptionRemove}: ${nitro.native('subscription.remove()')})`,
      '}',
    ]
  }
  const names = m.parameters.map((p) => p.name)
  const consumer = freeName('consumer', names)
  const args = names.map((name) => `${name}: ${name}`).join(', ')
  const convertArgs = m.parameters.flatMap((p) => {
    const expr = swiftConvert(p.type, p.name, 'toFacade', helpers, paramPosition(p))
    return expr === p.name ? [] : [`let ${p.name} = ${expr}`]
  })
  switch (m.kind) {
    case 'syncCall':
      return [
        `func ${m.name}(${wireParams(m.parameters, types)}) throws -> ${swiftWire(m.result, types, 'result')} {`,
        ...indent(convertArgs),
        `  let ${consumer} = self.${field}`,
        `  let result = try ${entry('fromJS')} { try ${consumer}.${m.name}(${args}) }`,
        `  return ${swiftConvert(m.result, 'result', 'toWire', helpers, 'result')}`,
        '}',
      ]
    case 'promiseCall': {
      const resultType = m.result.kind === 'void' ? 'Void' : swiftWire(m.result, types, 'promiseResult')
      const body =
        m.result.kind === 'void'
          ? [`  try await ${consumer}.${m.name}(${args})`]
          : [`  let result = try await ${consumer}.${m.name}(${args})`, `  return ${swiftConvert(m.result, 'result', 'toWire', helpers, 'promiseResult')}`]
      return [
        `func ${m.name}(${wireParams(m.parameters, types)}) throws -> ${nitro.promise(resultType)} {`,
        ...indent(convertArgs),
        `  let ${consumer} = self.${field}`,
        '  return .async { @MainActor in',
        ...indent(body),
        '  }',
        '}',
      ]
    }
    case 'voidCall':
      return [
        `func ${m.name}(${wireParams(m.parameters, types)}) throws {`,
        ...indent(convertArgs),
        `  let ${consumer} = self.${field}`,
        `  try ${entry('sendFromJS')} { try ${consumer}.${m.name}(${args}) }`,
        '}',
      ]
  }
}

/** The parameters of the closure around a React function, away from the names the closure uses itself. */
export const closureNames = (m: Exclude<Member, { kind: 'value' }>): string[] => {
  const own = ['js', 'provider', 'changes', 'answer', 'promise']
  return m.parameters.map((p) => freeName(p.name, own.includes(p.name) ? [...own, ...m.parameters.map((x) => x.name)] : []))
}

/** One closure of `<C>Functions` over a stored JS function of the provider struct, packing the generated structs. */
function jsFunction(contract: string, m: Member, types: Types, helpers: HelperSet, shape: ProvidedShape = {}): string[] {
  const enter = (call: string) => `ContractCore.${call}(js, ${helpers.facade}.${contract}.self, member: ${JSON.stringify(m.name)}`
  if (m.kind === 'value') {
    const getter = SPEC.valueGetter(m.name)
    const listener = SPEC.valueListener(m.name)
    // With a value struct the getter returns it and the listener receives it: unpack `.value` (a field).
    const read = shape.value
      ? swiftConvert(m.type, `try provider.${getter}.callSync().${SPEC.resultField}`, 'toFacade', helpers, 'field')
      : swiftConvert(m.type, `try provider.${getter}.callSync()`, 'toFacade', helpers, 'callbackResult')
    const listenerWire = shape.value ? shape.value.name : swiftWire(m.type, types, 'callbackParam')
    const update = shape.value ? swiftConvert(m.type, `value.${SPEC.resultField}`, 'toFacade', helpers, 'field') : swiftConvert(m.type, 'value', 'toFacade', helpers, 'callbackParam')
    return [
      `${m.name}: ${enter('jsValue')},`,
      `  read: { ${read} },`,
      '  subscribe: { onChange in',
      `    let ${SPEC.listenerParameter}: any Callback<(${listenerWire}), Void> = .native { value in onChange(${update}) }`,
      `    let subscription = try provider.${listener}.callSync(${SPEC.listenerParameter})`,
      `    return { subscription.${SPEC.valueSubscriptionRemove}.callAndForget() }`,
      '  })',
    ]
  }
  const names = closureNames(m)
  const wireArgs = shape.arguments
    ? [`${shape.arguments.name}(${m.parameters.map((p, i) => `${p.name}: ${swiftConvert(p.type, names[i]!, 'toWire', helpers, fieldPosition(p))}`).join(', ')})`]
    : m.parameters.map((p, i) => swiftConvert(p.type, names[i]!, 'toWire', helpers, 'callbackParam'))
  const head = names.length === 0 ? '{' : `{ ${names.join(', ')} in`
  // With a result struct the stored function returns it: unpack `.value` (a field).
  const result = (t: TypeRef, call: string) => (shape.result ? swiftConvert(t, `${call}.${SPEC.resultField}`, 'toFacade', helpers, 'field') : swiftConvert(t, call, 'toFacade', helpers, 'callbackResult'))
  switch (m.kind) {
    case 'syncCall':
      return [`${m.name}: ${head}`, `  try ${enter('callJS')}) { ${result(m.result, `try provider.${m.name}.callSync(${wireArgs.join(', ')})`)} }`, '}']
    case 'promiseCall':
      return [
        `${m.name}: ${head}`,
        `  try await ${enter('awaitJS')}) { answer in`,
        `    let promise = try provider.${m.name}.callSync(${wireArgs.join(', ')})`,
        m.result.kind === 'void' ? '    promise.addOnResolvedListener { answer.resolve {} }' : `    promise.addOnResolvedListener { value in answer.resolve { ${result(m.result, 'value')} } }`,
        '    promise.addOnRejectedListener { error in answer.reject(error) }',
        '  }',
        '}',
      ]
    case 'voidCall':
      return [`${m.name}: ${head}`, `  try ${enter('sendToJS')}) { try provider.${m.name}.callSync(${wireArgs.join(', ')}) }`, '}']
  }
}

export function swiftAdapterFile(contract: ContractModel, types: Types, header: string, names: ModuleNames, shapes: ReadonlyMap<string, ProvidedShape> = new Map()): string {
  const c = contract.name
  const F = names.swift
  const hybrid = SPEC.implementation(SPEC.hostClass(c))
  const helpers = new HelperSet('swift', types, F)
  const field = consumerField(contract)
  const members = contract.members.flatMap((m, i) => [...(i === 0 ? [] : ['']), ...swiftHostMember(m, types, helpers, `${F}.${c}.self`, field)])
  // One argument per member; every block but the last ends with a comma.
  const functionArgs = contract.members.flatMap((m, i) => {
    const block = jsFunction(c, m, types, helpers, shapes.get(m.name))
    if (i < contract.members.length - 1) block[block.length - 1] += ','
    return block
  })
  const p = SPEC.staticParameters
  const lines = [
    header,
    'internal import NitroModules',
    `@_spi(Generated) internal import ${SWIFT.runtimeModule}`,
    `internal import ${F}`,
    '',
    `/// \`${c}\` as JS sees it: every call goes through \`${F}.${SWIFT.consumer(c)}\`, so it reaches whoever provides \`${c}\` now.`,
    `final class ${hybrid}: ${SPEC.implementation(SPEC.hostClass(c))}Spec {`,
    `  private let ${field}: ${F}.${SWIFT.consumer(c)}`,
    '',
    `  init(consumer: ${F}.${SWIFT.consumer(c)}) throws {`,
    `    self.${field} = consumer`,
    '    try super.init()',
    '  }',
    '',
    ...indent(members),
    '',
    `  /// \`${SPEC.registryClass}.${SPEC.consumeStatic(c)}\`: checks the JS hash, then returns an object that follows the provider.`,
    `  static func consume(${p.hash}: String) throws -> ${hybrid} {`,
    `    try ContractCore.checkConsume(${F}.${c}.self, bundleHash: ${p.hash})`,
    `    return try ${hybrid}(consumer: ${F}.${c}.consumer(.${SWIFT.anyTarget}))`,
    '  }',
    '',
    `  /// \`${SPEC.registryClass}.${SPEC.provideStatic(c)}\`: wraps the stored JS functions and adds a line to the list.`,
    `  static func provide(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c)}, ${p.scope}: String?, ${p.enabled}: Bool) throws -> ${SPEC.implementation(SPEC.registrationClass)} {`,
    '    let js = ContractCore.scriptThread()',
    `    let functions = ${F}.${SWIFT.functions(c)}(`,
    ...indent(functionArgs, '      '),
    '    )',
    `    let provision = try ContractCore.provideFromJS(${F}.${c}.self, bundleHash: ${p.hash}, functions: functions, scope: ${p.scope}, enabled: ${p.enabled})`,
    `    return try ${SPEC.implementation(SPEC.registrationClass)}(provision: provision)`,
    '  }',
    '}',
  ]
  const helperLines = swiftHelpers(helpers)
  if (helperLines.length > 0) lines.push('', ...helperLines)
  lines.push('')
  return lines.join('\n')
}

export function swiftRegistryFile(contracts: readonly ContractModel[], header: string): string {
  const F = SWIFT.runtimeModule
  const p = SPEC.staticParameters
  const registration = SPEC.implementation(SPEC.registrationClass)
  const lines = [
    header,
    'internal import NitroModules',
    `@_spi(Generated) internal import ${F}`,
    '',
    '/// The handle JS keeps for a provider it registered.',
    `final class ${registration}: ${registration}Spec {`,
    `  private let provision: ${F}.Provision`,
    '',
    `  init(provision: ${F}.Provision) throws {`,
    '    self.provision = provision',
    '    try super.init()',
    '  }',
    '',
    `  func ${SPEC.registrationMethods.setEnabled}(enabled: Bool) throws {`,
    '    try ContractCore.setEnabled(provision, enabled)',
    '  }',
    '',
    `  func ${SPEC.registrationMethods.withdraw}() throws {`,
    '    try ContractCore.withdraw(provision)',
    '  }',
    '}',
    '',
    '/// One static per contract; each delegates to the contract\'s adapter.',
    `final class ${SPEC.implementation(SPEC.registryClass)}: ${SPEC.implementation(SPEC.registryClass)}Spec {`,
    `  static func ${SPEC.connectStatic}(drain: any Callback<(), Void>, surfaceChanged: any Callback<(String, Bool), Void>) throws {`,
    '    ContractCore.connect(wake: { drain.callAndForget() }, ping: { try drain.callSync() }, surfaceChanged: { id, isActive in surfaceChanged.callAndForget(id, isActive) })',
    '  }',
    '',
    `  static func ${SPEC.drainStatic}() throws {`,
    '    ContractCore.drain()',
    '  }',
  ]
  contracts.forEach((c) => {
    const hybrid = SPEC.implementation(SPEC.hostClass(c.name))
    lines.push('')
    lines.push(
      `  static func ${SPEC.consumeStatic(c.name)}(${p.hash}: String) throws -> (any ${hybrid}Spec) {`,
      `    try ${hybrid}.consume(${p.hash}: ${p.hash})`,
      '  }',
      '',
      `  static func ${SPEC.provideStatic(c.name)}(${p.hash}: String, ${p.provider}: ${SPEC.providerStruct(c.name)}, ${p.scope}: String?, ${p.enabled}: Bool) throws -> (any ${registration}Spec) {`,
      `    try ${hybrid}.provide(${p.hash}: ${p.hash}, ${p.provider}: ${p.provider}, ${p.scope}: ${p.scope}, ${p.enabled}: ${p.enabled})`,
      '  }',
    )
  })
  lines.push('}', '')
  return lines.join('\n')
}

/** The app imports the generated module alone: it brings the runtime's `Contracts`, `ProvidedValue` and the rest. */
export function swiftExportsFile(header: string): string {
  return `${header}\n@_exported import ${SWIFT.runtimeModule}\n`
}
