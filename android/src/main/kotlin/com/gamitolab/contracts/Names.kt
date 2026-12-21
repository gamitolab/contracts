/*
 * NAMES of the Android runtime. This file is the runtime's one place for them.
 *
 * Public identifiers and where each is declared (a rename is an edit of that declaration and of this list):
 *
 *   package              com.gamitolab.contracts
 *   Contracts            Contracts.kt  entry point: provide, consume
 *   Provision            Contracts.kt  handle: withdraw(), setEnabled(enabled)
 *   ContractSurface      ExplicitForm.kt  receiver of the explicit form `consume` (resolution rule 1);
 *                        the base's `SurfaceHost` gets the same form (nitro/kotlin/.../ExplicitFormHosts.kt)
 *   Contract             Contract.kt   base class of the generated contract tokens
 *   ConsumerTarget       Contract.kt   AnyProvider or Named(id)
 *   ProvidedValue        Values.kt     value: T, set(value)
 *   ConsumedValue        Values.kt     current, addListener(listener)
 *   ValueSubscription    Values.kt     remove()
 *   ContractException    Errors.kt     contract, member, reason
 *   ContractFailureReason Errors.kt    NoProvider, NotProvidedHere(id), ContractMismatch(bundleHash, binaryHash),
 *                                      RuntimeGone, WrongThread, TimedOut, ProviderFailed(message)
 *
 * Library-internal names the emitted code calls (`FIXED_RUNTIME` in `src/generator/emit/names.ts`): ContractCall, ContractCore,
 * JSValueSource. They are `internal`: the generated facade and adapters compile into the same module.
 *
 * The reason strings and wire keys below cross the bridge and are read by the JS runtime
 * (src/runtime/names.ts, REASONS and WIRE). They are internal and may keep these spellings whatever the public
 * names become.
 */
package com.gamitolab.contracts

/** Reason strings on the wire; the same values as the JS runtime's `REASONS`. */
internal object ReasonNames {
  const val NO_PROVIDER = "no-provider"
  const val NOT_PROVIDED_HERE = "not-provided-here"
  const val CONTRACT_MISMATCH = "contract-mismatch"
  const val RUNTIME_GONE = "runtime-gone"
  const val WRONG_THREAD = "wrong-thread"
  const val TIMED_OUT = "timed-out"
  const val PROVIDER_FAILED = "provider-failed"
}

/** The marked-JSON wire convention; the same as the JS runtime's `WIRE`. */
internal object WireNames {
  const val MARKER = "contracts-failure"
  const val VERSION = 1
  const val KEY_VERSION = "v"
  const val KEY_REASON = "reason"
  const val KEY_CONTRACT = "contract"
  const val KEY_MEMBER = "member"
  const val KEY_BUNDLE_HASH = "bundleHash"
  const val KEY_BINARY_HASH = "binaryHash"
  const val KEY_MESSAGE = "message"
  /** Native-only key: the id named in a `not-provided-here` failure. The JS parser ignores unknown keys. */
  const val KEY_ID = "id"
}
