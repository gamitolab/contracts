/**
 * The name tables of the emitters: every name an emitted file writes, one table per language, in this one module.
 * The validator derives its reserved names from these tables too, so emitted code and refusals agree.
 *
 * Renaming a public name is one edit here (TypeScript: in `src/runtime/names.ts`, which `TS` reads).
 *
 * Three kinds of names live here:
 * - names the emitters invent per contract (`ShopConsumer`, `HybridShop`, `consumeShop`);
 * - names of the fixed runtime that emitted code calls but does not declare (`FIXED_RUNTIME`): the interface the
 *   JS runtime, the iOS runtime and the Android runtime must provide;
 * - platform names that a contract type may not take because emitted code uses them unqualified.
 */
import type { PrimitiveKind } from '../model'
import { ERROR_FIELDS, PUBLIC_API, REASONS } from '../../runtime/names'

/** The npm package of this library; contract files import the vocabulary from it. */
export const PACKAGE_NAME = '@gamitolab/contracts'

/** Bumped when emitted output changes for an unchanged contract; written into the manifest. */
export const EMITTER_VERSION = 1

/** The generator command. */
export const GENERATOR_BIN = 'contracts'

/** The names of one generated module. An app has one; a library that brings its own contracts has its own. */
export interface ModuleNames {
  /** The Swift module the app imports, and the root of every other name: `AppContracts`. */
  readonly swift: string
  /** The Swift module of the Nitro adapters, and the C++ library: `AppContractsCore`. */
  readonly core: string
  /** The Kotlin package the app imports: `appcontracts`. */
  readonly kotlin: string
  /** The Kotlin package of nitrogen's code and the adapters. */
  readonly kotlinCore: string
  /** The C++ namespace, below `margelo::nitro`. */
  readonly namespace: string
  /** The npm name: `app-contracts`. */
  readonly npm: string
}

export const DEFAULT_MODULE = 'AppContracts'

/** nitrogen writes the module name into its file names, so its length is part of their limit. */
export const MODULE_NAME_MAX = 24

/** A Swift module name that every other name can derive from, short enough, and that neither Nitro UI nor the runtime uses. */
export const isModuleName = (name: string) => /^[A-Z][A-Za-z0-9]*$/.test(name) && name.length <= MODULE_NAME_MAX && !/^(NitroUI|NitroModules|NitroContracts$|Contracts$)/.test(name)

export function moduleNames(swift: string = DEFAULT_MODULE): ModuleNames {
  const namespace = swift.toLowerCase()
  return {
    swift,
    core: `${swift}Core`,
    kotlin: namespace,
    kotlinCore: `com.margelo.nitro.${namespace}`,
    namespace,
    npm: swift.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(),
  }
}

/** The environments nitrogen distinguishes: the npm package its JavaScript loads Nitro from, and its Android build. */
export type NitroEnvironment = 'bare' | 'react-native'

/** The npm package an app of each environment has Nitro from. The specs import its types from there. */
export const NITRO_PACKAGE: Record<NitroEnvironment, string> = { bare: 'nitro-core', 'react-native': 'react-native-nitro-modules' }

/** The `nitro.json` of a generated module. */
export function nitroConfig(names: ModuleNames = moduleNames(), environment: NitroEnvironment = 'bare'): Record<string, unknown> {
  return {
    environment,
    cxxNamespace: [names.namespace],
    apple: { moduleName: names.core },
    android: { namespace: [names.namespace], cxxLibName: names.core },
    ignorePaths: ['**/node_modules'],
  }
}

/** A name for something of the generated code that nothing in `taken`, the names the contract gives, has already. */
export const freeName = (name: string, taken: readonly string[]): string => (taken.includes(name) ? freeName(`${name}_`, taken) : name)

export const capitalize = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** Names inside the Nitro specs and the JS module nitrogen builds from them. Internal: no app code names them. */
export const SPEC = {
  /** Hybrid class with one `consume<C>` and one `provide<C>` static per contract. */
  registryClass: 'Contracts',
  /** The handle of a React provider, a hybrid object with methods. */
  registrationClass: 'Registration',
  /** The registry's statics that belong to no contract. */
  connectStatic: 'connect',
  drainStatic: 'drain',
  registrationMethods: { setEnabled: 'setEnabled', withdraw: 'withdraw' },
  /** One module-wide subscription struct. */
  valueSubscription: 'ValueSubscription',
  valueSubscriptionRemove: 'remove',
  /** The host-provided hybrid class of a contract has the contract's own name. */
  hostClass: (contract: string) => contract,
  /** The struct of functions React hands over. */
  providerStruct: (contract: string) => `${contract}Provider`,
  consumeStatic: (contract: string) => `consume${contract}`,
  provideStatic: (contract: string) => `provide${contract}`,
  staticParameters: { hash: 'hash', provider: 'provider', scope: 'scope', enabled: 'enabled' },
  /** The parameter name of a value listener. */
  listenerParameter: 'listener',
  valueGetter: (member: string) => `get${capitalize(member)}`,
  valueListener: (member: string) => `addOn${capitalize(member)}ChangedListener`,
  /**
   * The argument struct of a React-provided call member, taken as the single parameter of the stored
   * function, so nitrogen's file name for the function type no longer grows with the member's parameter list.
   */
  argumentStruct: (contract: string, member: string) => `${contract}${capitalize(member)}Arguments`,
  /** The name of that single parameter (`arguments` is reserved in a strict-mode spec file). */
  argumentParameter: 'args',
  /** The struct that carries a long result of a React-provided call member, with one field. */
  resultStruct: (contract: string, member: string) => `${contract}${capitalize(member)}Result`,
  /** The struct that carries a long value of a React-provided value member, with the same one field. */
  valueStruct: (contract: string, member: string) => `${contract}${capitalize(member)}Value`,
  resultField: 'value',
  /** The struct that carries the Promise of a React-provided member, on the line whose functions cannot return one. */
  promiseStruct: (contract: string, member: string) => `${contract}${capitalize(member)}Promise`,
  promiseField: 'promise',
  /** `U | undefined` for a union of types `U`, a type of its own in the specs. No contract type may have this prefix. */
  optionalUnion: (union: string) => `Variant_${union}`,
  /** Implementation class names nitrogen binds the specs to (one concrete class per contract). */
  implementation: (hybridClass: string) => `Hybrid${hybridClass}`,
  specFile: (contract: string) => `${contract}.nitro.ts`,
  registryFile: 'Contracts.nitro.ts',
  /** The nitro-core 64-bit types the vocabulary's `Int64`/`UInt64` map to. */
  int64: 'Int64',
  uint64: 'UInt64',
} as const

/** Names the generated TypeScript half writes. */
export const TS = {
  /** The package the token type is imported from: the fixed JS runtime must export the type there. */
  runtimeModule: PACKAGE_NAME,
  /** Suffix of the generated file next to a contract file's name (`shop.contract.ts` gives `shop.contract.generated.ts`). */
  generatedSuffix: '.generated.ts',
  /** The module next to the generated files that loads the registry class. */
  registryFile: 'registry',
  /** The token member that says whether the binary has the contract's two statics. */
  tokenKnown: 'known',
  tokenConnect: 'connect',
  tokenDrain: 'drain',
  /** Member kinds as the token describes them. */
  memberKind: { syncCall: 'sync', promiseCall: 'promise', voidCall: 'void', value: 'value' },
  /** The React-side public API of the fixed runtime (kept in the runtime's own names module). */
  publicApi: PUBLIC_API,
  errorFields: ERROR_FIELDS,
  reasons: REASONS,
} as const

/** Swift names. */
export const SWIFT = {
  /** The module of the fixed runtime. The generated one exports it again, so the app imports one module. */
  runtimeModule: 'NitroContracts',
  /** Entry point (`Contracts.provide`, `Contracts.consume`); only doc comments name it. */
  entryPoint: 'Contracts',
  /** The error a consumer call or `Contracts.provide` throws, its cause field and the cause cases. */
  error: 'ContractError',
  errorReasonField: ERROR_FIELDS.reason,
  errorReasonType: 'Reason',
  errorReasonCases: {
    noProvider: 'noProvider',
    notProvidedHere: 'notProvidedHere(id:)',
    contractMismatch: `contractMismatch(${ERROR_FIELDS.bundleHash}:${ERROR_FIELDS.binaryHash}:)`,
    runtimeGone: 'runtimeGone',
    wrongThread: 'wrongThread',
    timedOut: 'timedOut',
    providerFailed: 'providerFailed(message:)',
  },
  providedValue: 'ProvidedValue',
  consumedValue: 'ConsumedValue',
  /** `ConsumedValue`'s package method for a listener that belongs to the JS runtime (dropped at will-destroy). */
  jsListener: 'addJSListener',
  valueSubscription: 'ValueSubscription',
  provision: 'Provision',
  /** The `ConsumerTarget` case that means "whoever provides now". */
  anyTarget: 'anyProvider',
  /** The fixed protocol every generated contract token conforms to. */
  contractProtocol: 'Contract',
  providerProtocol: (contract: string) => `${contract}Provider`,
  consumer: (contract: string) => `${contract}Consumer`,
  /** The closures over a React line's JS functions, built by the core adapter (internal members). */
  functions: (contract: string) => `${contract}Functions`,
  /** Case names of the app-facing enum of a union of primitives. */
  unionCase: {
    string: 'string',
    number: 'number',
    boolean: 'boolean',
    int64: 'int64',
    uint64: 'uint64',
    arrayBuffer: 'bytes',
  } satisfies Record<PrimitiveKind, string>,
  /** Positional case names nitrogen gives a variant (`first`, `second`, ...). */
  variantCases: ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'],
  /** Conversion helpers in adapter files: `toWire<Type>`, `toFacade<Type>`. */
  toWire: (type: string) => `toWire${type}`,
  toFacade: (type: string) => `toFacade${type}`,
} as const

/** Kotlin names. */
export const KOTLIN = {
  /** The package of the fixed runtime. */
  runtimePackage: 'com.gamitolab.contracts',
  /** What marks the runtime's functions that only generated code calls. */
  optIn: 'InternalContractsApi',
  /** Runs when the registry loads, on either line of Nitro. */
  promiseClasses: [
    'init {',
    '  // Nitro looks up the class of a promise callback on the thread that calls the first one. When a runtime ends',
    '  // with a promise pending, that is a thread of the JavaScript engine, which cannot see the classes of the',
    '  // app, and the process aborts. These two calls look both classes up here.',
    '  Promise.resolved(Unit).then {}',
    '  Promise.rejected<Unit>(IllegalStateException()).catch {}',
    '}',
  ],
  /** `object Contracts`: avoids `kotlinx.coroutines.channels.Channel`. */
  entryPoint: 'Contracts',
  /** `Throwable.cause` is taken, so the cause field is `reason` here too. */
  error: 'ContractException',
  errorReasonField: ERROR_FIELDS.reason,
  errorReasonType: 'ContractFailureReason',
  errorReasonCases: {
    noProvider: 'NoProvider',
    notProvidedHere: 'NotProvidedHere(id)',
    contractMismatch: `ContractMismatch(${ERROR_FIELDS.bundleHash}, ${ERROR_FIELDS.binaryHash})`,
    runtimeGone: 'RuntimeGone',
    wrongThread: 'WrongThread',
    timedOut: 'TimedOut',
    providerFailed: 'ProviderFailed(message)',
  },
  providedValue: 'ProvidedValue',
  consumedValue: 'ConsumedValue',
  /** `ConsumedValue`'s internal method for a listener that belongs to the JS runtime. */
  jsListener: 'addJavaScriptListener',
  valueSubscription: 'ValueSubscription',
  provision: 'Provision',
  anyTarget: 'AnyProvider',
  contractClass: 'Contract',
  providerInterface: (contract: string) => `${contract}Provider`,
  consumer: (contract: string) => `${contract}Consumer`,
  functions: (contract: string) => `${contract}Functions`,
  /** Subclass names of the app-facing sealed class of a union of primitives. */
  unionCase: {
    string: 'StringValue',
    number: 'NumberValue',
    boolean: 'BooleanValue',
    int64: 'Int64Value',
    uint64: 'UInt64Value',
    arrayBuffer: 'BytesValue',
  } satisfies Record<PrimitiveKind, string>,
  /** Property holding the raw value of a string or numeric enum entry. */
  enumValue: 'value',
  variantCases: ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'],
  toWire: (type: string) => `toWire${type}`,
  toFacade: (type: string) => `toFacade${type}`,
} as const

/**
 * Symbols of the fixed runtime that emitted code references, per language, with the shape emitted code assumes.
 * Emitted code declares none of them. This is the interface the JS, iOS and Android runtimes must provide.
 */
export const FIXED_RUNTIME = {
  ts: {
    ContractToken: 'type ContractToken<Shape, Hybrid, Functions>: { name: string; hash: string; members: Record<keyof Shape, MemberDescriptor>; known(): boolean; connect(drain: () => void, surfaceChanged: (id: string, isActive: boolean) => void): void; drain(): void; consume(hash: string): Hybrid; provide(hash: string, functions: Functions, scope: string | undefined, enabled: boolean): Registration-hybrid }, exported as a type from the package root',
    MemberDescriptor: "{ kind: 'sync' | 'promise' | 'void' } | { kind: 'value'; get: string; listen: string }, the type of each entry of ContractToken.members",
  },
  swift: {
    Contract: 'public protocol Contract { associatedtype Provider; associatedtype Consumer; associatedtype Functions; static var name: String { get }; static var hash: String { get }; static func consumer(_ target: ConsumerTarget) -> Consumer }',
    ConsumerTarget: 'public enum ConsumerTarget: Sendable, the target of a consumer: `.anyProvider` or one named id (the explicit form)',
    ProvidedValue: 'public final class ProvidedValue<T>, what a host provider exposes for a Value<T> member',
    ConsumedValue: '@MainActor public struct or class ConsumedValue<T>: `current` (throws) and `addListener(_ listener: @escaping (T) -> Void) -> ValueSubscription`',
    ValueSubscription: 'the facade subscription type with `remove()` (main actor), Sendable',
    JSValueSource: 'JSValueSource<T>, built by the core adapter from a React line: ContractCore.jsValue(_:member:read:subscribe:)',
    ContractCall: '@MainActor enum with sync/promise/void/value: resolve the line, check thread and generation, call the host closure with C.Provider or the React closure with C.Functions',
    ContractCore: 'enum used by adapters: checkConsume(_:bundleHash:) throws; provideFromJS(_:bundleHash:functions:scope:enabled:) throws -> Provision; providerFailed(_:member:_:) -> Error; jsValue(_:member:read:subscribe:) -> JSValueSource<T>',
    Provision: 'the handle of a React line: setEnabled(_:), withdraw() (main actor), Sendable',
  },
  kotlin: {
    Contract: 'abstract class Contract<P, C, F> { abstract val name: String; abstract val hash: String; abstract fun consumer(target: ConsumerTarget): C }',
    ConsumerTarget: 'sealed class ConsumerTarget: `ConsumerTarget.AnyProvider` or one named id (the explicit form)',
    ProvidedValue: 'class ProvidedValue<T>',
    ConsumedValue: 'class ConsumedValue<T>: `current` (throws) and `addListener((T) -> Unit): ValueSubscription`',
    ValueSubscription: 'the facade subscription type with `remove()`',
    JSValueSource: 'JSValueSource<T>, built by ContractCore.jsValue(contract, member, read, subscribe)',
    ContractCall: 'object with sync/promise (suspend; starts on the main thread)/void/value, same role as Swift',
    ContractCore: 'object used by adapters: checkConsume(contract, bundleHash); provideFromJS(contract, bundleHash, functions, scope, enabled): Provision; providerFailed(contract, member, error): Throwable; jsValue(contract, member, read, subscribe)',
    Provision: 'the handle of a React line: setEnabled(enabled), withdraw()',
  },
} as const

/**
 * The runtime's other public types. The app sees them next to the generated ones, so a contract or a contract type may
 * not take their names. `test/generator/runtime-names.test.ts` scans the runtime's sources against this list.
 */
export const NATIVE_RUNTIME_NAMES: readonly string[] = ['ContractIntegration', 'InternalContractsApi', 'JSAnswer', 'JSListener', 'JSRuntime', 'ValueChanges']

export const SWIFT_FIXED = Object.keys(FIXED_RUNTIME.swift)
export const KOTLIN_FIXED = Object.keys(FIXED_RUNTIME.kotlin)
export const TS_FIXED = Object.keys(FIXED_RUNTIME.ts)

/**
 * Type names that emitted code uses unqualified in Swift, Kotlin or TypeScript, or that nitrogen's output uses in
 * the module. A contract or a named type may not take one, ignoring case.
 */
export const PLATFORM_TYPE_NAMES: Readonly<Record<'Swift' | 'Kotlin' | 'TypeScript' | 'Nitro', readonly string[]>> = {
  Swift: [
    'String', 'Bool', 'Double', 'Float', 'Int', 'Int32', 'Int64', 'UInt64', 'Array', 'Dictionary', 'Optional', 'Set',
    'Result', 'Error', 'Void', 'Never', 'Any', 'AnyObject', 'Sendable', 'Equatable', 'Hashable', 'CaseIterable',
    'Task', 'MainActor', 'Data', 'Foundation', 'Swift',
  ],
  Kotlin: [
    'Boolean', 'Long', 'ULong', 'Unit', 'List', 'Map', 'Nothing', 'Pair', 'Throwable', 'Exception', 'ByteArray',
    'DoubleArray', 'BooleanArray', 'LongArray', 'ULongArray', 'Function', 'Kotlin',
  ],
  TypeScript: ['Object', 'Number', 'Symbol', 'BigInt', 'Record', 'Promise', 'Date', 'Map', 'ReadonlyArray'],
  Nitro: ['HybridObject', 'Callback', 'ArrayBuffer', 'AnyMap', 'AnyJSON', 'NitroModules', 'RuntimeError', 'Promise', 'Null', 'Int64', 'UInt64'],
}

/** Names the emitters derive from a contract name, besides the contract's own (token, spec class). */
export function contractDerivedNames(contract: string): string[] {
  const hybrid = SPEC.implementation(contract)
  return [
    SPEC.providerStruct(contract),
    SWIFT.consumer(contract),
    SWIFT.functions(contract),
    hybrid,
    `${hybrid}Spec`,
    `J${hybrid}Spec`,
  ]
}

/**
 * Names the emitters may derive from one member of a contract (its argument, result and value structs). Reserved for every member, used or not, so
 * whether a member is packed never decides whether a name collides.
 */
export function memberDerivedNames(contract: string, member: string, isValue: boolean): string[] {
  return isValue ? [SPEC.valueStruct(contract, member)] : [SPEC.argumentStruct(contract, member), SPEC.resultStruct(contract, member), SPEC.promiseStruct(contract, member)]
}

/** Fixed names the emitters declare (nitrogen classes) or reference unqualified (fixed runtime). */
export const FIXED_NAMES: readonly string[] = [...new Set([
  SPEC.registryClass,
  SPEC.registrationClass,
  SPEC.valueSubscription,
  SPEC.implementation(SPEC.registryClass),
  `${SPEC.implementation(SPEC.registryClass)}Spec`,
  SPEC.implementation(SPEC.registrationClass),
  `${SPEC.implementation(SPEC.registrationClass)}Spec`,
  // The app-facing entry point is also the registry class's name (`Contracts`): one reserved name, two roles.
  SWIFT.entryPoint,
  KOTLIN.entryPoint,
  SWIFT.error,
  KOTLIN.error,
  KOTLIN.errorReasonType,
  ...SWIFT_FIXED,
  ...KOTLIN_FIXED,
  ...TS_FIXED,
  ...NATIVE_RUNTIME_NAMES,
])]

/** Prefixes of names nitrogen invents for its own helper types (`Variant_String_Double`, `Promise_void`, ...). */
export const NITROGEN_PREFIXES: readonly string[] = ['Variant_', 'Promise_', 'Callback_', 'Func_', 'Result_', 'std__', 'SwiftContainer_', 'Record_']

/** nitrogen's `escapeCppName` (`src/syntax/helpers.ts` of the nitrogen package): non-identifier characters become `_`, and a leading digit gets a `_`. */
export function escapeCppName(name: string): string {
  const escaped = name.replace(/[^a-zA-Z0-9_]/g, '_')
  return /^[a-zA-Z_]/.test(escaped) ? escaped : `_${escaped}`
}

/**
 * The Kotlin (and C++) entry name of a string enum value or numeric enum member, as nitrogen writes it and as the
 * app-facing Kotlin enum uses it: `'in-store'` gives `IN_STORE`, `'3d'` gives `_3D`.
 */
export function enumEntryName(value: string): string {
  return escapeCppName(value).toUpperCase()
}

/** The Swift case name, as nitrogen writes it and as the app-facing Swift enum uses it: `IN_STORE` gives `inStore`. */
export function swiftEnumCaseName(value: string): string {
  const parts = enumEntryName(value).split('_').filter((part) => part !== '')
  const camel = parts.length === 0 ? '' : parts[0]!.toLowerCase() + parts.slice(1).map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('')
  return /^[A-Za-z_]/.test(camel) ? camel : `_${camel}`
}

/** Swift case names that cannot follow a `.` even in backticks, plus the bare `_`. */
export const SWIFT_UNUSABLE_CASES: readonly string[] = ['_', 'self', 'init', 'super', 'type', 'protocol']

/** The languages in which `name` is a platform type name the emitters use, ignoring case. */
export function platformTypeIn(name: string): string[] {
  const key = name.toLowerCase()
  return Object.entries(PLATFORM_TYPE_NAMES)
    .filter(([, names]) => names.some((n) => n.toLowerCase() === key))
    .map(([language]) => language)
}
