/**
 * @gamitolab/contracts: typed two-way contracts between native code and React.
 *
 * - The contract vocabulary (`Contract`, `Value`, `Int64`, `UInt64`): types only, the only names a contract file
 *   imports, so a contract file pulls in no runtime code.
 * - The React side: provide, consume, the value hook, the typed error, surfaces.
 *
 * This entry works on every framework. Metro resolves `react-native.ts` instead, which adds React Native's root views
 * as surfaces. The generator is the `@gamitolab/contracts/generator` entry.
 */
export type { Contract, Int64, UInt64, Value } from './contract'
export { consume, useContract } from './runtime/consume'
export { ContractError } from './runtime/errors'
export type { ContractFailureReason } from './runtime/names'
export { provide, providedValue, useProvide } from './runtime/provide'
export { ContractSurface, type ContractSurfaceProps } from './runtime/surface'
export type { ContractToken, MemberDescriptor } from './runtime/token'
export type { Consumer, ProvidedValue, ProvideOptions, ProviderOf, Provision, ValueRef } from './runtime/types'
export { useValue } from './runtime/value'
