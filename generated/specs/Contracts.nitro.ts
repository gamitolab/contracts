// Shipped by @gamitolab/contracts in place of an app's contract code: the registry for no contract, which
// nitrogen accepts. `contracts generate` (README "Generating") replaces this file. Do not edit.
import { Android, iOS, type HybridObject } from 'nitro-core'

export * from '#nitro/Registration'
export * from '#nitro/Contracts'

/** Returned by every value listener: `remove()` stops the notifications. */
export type ValueSubscription = {
  remove: () => void
}

/** The handle of a provider registered from JS. */
@iOS({ language: 'swift', implementation: { className: 'HybridRegistration' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridRegistration' } })
export declare class Registration extends HybridObject {
  setEnabled(enabled: boolean): void
  withdraw(): void
}

/** One static per contract to consume it from JS and one to provide it from JS; each carries the JS hash. */
@iOS({ language: 'swift', implementation: { className: 'HybridContracts' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridContracts' } })
export declare class Contracts extends HybridObject {
}
