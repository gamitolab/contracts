/*
 * The strings that cross the bridge. The iOS runtime (`RuntimeNames.swift`) and the JavaScript runtime
 * (`src/runtime/names.ts`, `REASONS` and `WIRE`) use the same ones; `WireTest` pins the exact text.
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
