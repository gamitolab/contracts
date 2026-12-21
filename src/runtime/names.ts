/**
 * The names of the JS runtime. This file is the runtime's one place for them. Renaming one is an edit here
 * (and, for an exported identifier, of its declaration).
 *
 * The generator's TypeScript name table (`src/generator/emit/names.ts`, `TS`) reads these, so the generator and
 * the runtime cannot disagree.
 */

/** Exported identifiers of the React-side API, as written in `src/index.ts`. */
export const PUBLIC_API = {
  consumeHook: 'useContract',
  consume: 'consume',
  valueHook: 'useValue',
  provideHook: 'useProvide',
  provide: 'provide',
  providedValue: 'providedValue',
  providedValueType: 'ProvidedValue',
  provision: 'Provision',
  valueRef: 'ValueRef',
  consumer: 'Consumer',
  providerOf: 'ProviderOf',
  provideOptions: 'ProvideOptions',
  enabledOption: 'enabled',
  error: 'ContractError',
  reasonType: 'ContractFailureReason',
  token: 'ContractToken',
  memberDescriptor: 'MemberDescriptor',
  surface: 'ContractSurface',
  surfaceProps: 'ContractSurfaceProps',
} as const

/** Field names of `ContractError`. `reason`, not `cause`, so the standard `Error.cause` stays free. */
export const ERROR_FIELDS = {
  reason: 'reason',
  contract: 'contract',
  member: 'member',
  bundleHash: 'bundleHash',
  binaryHash: 'binaryHash',
  raw: 'raw',
} as const

/** The failure reasons (the second one keeps the word "surface" out of the name). */
export const REASONS = {
  noProvider: 'no-provider',
  notProvidedHere: 'not-provided-here',
  contractMismatch: 'contract-mismatch',
  runtimeGone: 'runtime-gone',
  wrongThread: 'wrong-thread',
  timedOut: 'timed-out',
  providerFailed: 'provider-failed',
  unknownContract: 'unknown-contract',
} as const

export type ContractFailureReason = (typeof REASONS)[keyof typeof REASONS]

/**
 * The marked-JSON wire convention . Internal: the marker and the keys cross the bridge and are
 * read by the native runtimes too, so they are independent of the public names.
 */
export const WIRE = {
  marker: 'contracts-failure',
  version: 1,
  keys: { version: 'v', reason: 'reason', contract: 'contract', member: 'member', bundleHash: 'bundleHash', binaryHash: 'binaryHash', message: 'message' },
} as const
