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

/**
 * The Nitro module that holds the emitted specs and nitrogen's output. Its `nitro.json` must use these values
 * (`nitroConfig()`); the Kotlin package of nitrogen's code follows from `androidNamespace`.
 *
 * The Apple module and the Android C++ library may not start with `NitroUI`, which Nitro UI's
 * CLI reserves for the framework's own modules (`discoverModules` refuses them). The C++ and Android namespaces stay:
 * the CLI only asks them to be unique, and the Kotlin package of nitrogen's code derives from `androidNamespace`.
 */
export const NITRO_MODULE = {
  cxxNamespace: ['contracts'],
  appleModule: 'NitroContractsCore',
  androidNamespace: ['contracts'],
  cxxLibName: 'NitroContractsCore',
  /** The npm package nitrogen's runtime and the specs import. */
  runtimePackage: 'nitro-core',
} as const

/** The `nitro.json` the generated Nitro module needs (written by whoever sets the module up, not by the emitters). */
export function nitroConfig(): Record<string, unknown> {
  return {
    environment: 'bare',
    cxxNamespace: [...NITRO_MODULE.cxxNamespace],
    apple: { moduleName: NITRO_MODULE.appleModule },
    android: { namespace: [...NITRO_MODULE.androidNamespace], cxxLibName: NITRO_MODULE.cxxLibName },
    // `test/` holds golden spec files of other contract sets; they are not part of the module.
    ignorePaths: ['**/node_modules', '**/.build', '**/.swiftpm', '**/test/**'],
  }
}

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

/** Swift names. `facadeModule` is what the app imports; `coreModule` holds nitrogen's code and the adapters. */
export const SWIFT = {
  facadeModule: 'NitroContracts',
  coreModule: NITRO_MODULE.appleModule,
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
  /** Case names of a union of primitives in the app-facing enum (a public-name choice, see the report). */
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

/** Kotlin names. `facadePackage` is what the app imports. */
export const KOTLIN = {
  facadePackage: 'com.gamitolab.contracts',
  corePackage: `com.margelo.nitro.${NITRO_MODULE.androidNamespace.join('.')}`,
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
  /** Subclass names of the sealed class of a union of primitives (a public-name choice, see the report). */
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
 * Every other type the fixed native runtime declares at top level (any access level), in the facade module or Kotlin
 * package the generated facade compiles into, or in the core module nitrogen's types compile into. A contract
 * or a contract type may not take one; `test/generator/runtime-names.test.ts` scans the runtime sources against it.
 */
export const NATIVE_RUNTIME_NAMES: readonly string[] = [
  // Both platforms
  'ContractRuntime', 'ContractIntegration', 'JSRuntime', 'JSListener', 'ValueMirror', 'Wire', 'Relay', 'RelayKey',
  'ListenerOwner', 'RuntimeNames',
  // Swift
  'Cancel', 'StartedSource', 'UncheckedBox', 'PendingRegistration',
  // Kotlin
  'MainThread', 'MainThreadPort', 'Line', 'LineProvider', 'ValueAccess', 'FlatJson', 'ReasonNames', 'WireNames',
  // Kotlin, Android library only (android/nitro/kotlin)
  'AndroidMainThread',
]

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
  return isValue ? [SPEC.valueStruct(contract, member)] : [SPEC.argumentStruct(contract, member), SPEC.resultStruct(contract, member)]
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
