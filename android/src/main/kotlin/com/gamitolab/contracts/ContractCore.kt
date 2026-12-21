package com.gamitolab.contracts

/** What the generated core adapters call (`FIXED_RUNTIME` in `src/generator/emit/names.ts`). JavaScript calls these on the main thread. */
internal object ContractCore {
  /** JavaScript consumes [contract] with the bundle's hash. A mismatch throws `ContractMismatch` with both hashes. */
  fun checkConsume(contract: Contract<*, *, *>, bundleHash: String) {
    ContractRuntime.require(contract.name, null)
    if (bundleHash != contract.hash) {
      throw ContractException(contract.name, null, ContractFailureReason.ContractMismatch(bundleHash, contract.hash))
    }
  }

  /**
   * JavaScript provides [contract]: adds a React line for [scope] (null: module level) in the current runtime
   * generation. A hash mismatch stores a refused line, so later consumers fail with `ContractMismatch`, and throws.
   */
  fun <F> provideFromJS(contract: Contract<*, *, F>, bundleHash: String, functions: F, scope: String?, enabled: Boolean): Provision {
    val runtime = ContractRuntime.require(contract.name, null)
    runtime.checkMain(contract.name, null)
    if (bundleHash != contract.hash) {
      val refusal = ContractFailureReason.ContractMismatch(bundleHash, contract.hash)
      runtime.addRefused(contract.name, functions, scope, refusal)
      throw ContractException(contract.name, null, refusal)
    }
    val line = runtime.addReact(contract.name, functions, scope, enabled)
    return Provision(runtime, contract.name, line.id)
  }

  /** The typed failure for an error a JavaScript provider raised (the payload when the marker is present). */
  fun providerFailed(contract: Contract<*, *, *>, member: String, error: Throwable): Throwable {
    if (error is ContractException) return error
    return Wire.fromJavaScript(contract.name, member, error.message ?: error.toString())
  }

  /**
   * The typed failure for an error a host provider raised: `ProviderFailed` with its own message, never read
   * for the marker, which only errors that crossed from JavaScript carry. A `ContractException` (for example from a
   * call the provider made to another contract) passes through unchanged.
   */
  fun hostProviderFailed(contract: Contract<*, *, *>, member: String, error: Throwable): Throwable {
    if (error is ContractException) return error
    return ContractException(contract.name, member, ContractFailureReason.ProviderFailed(error.message ?: error.toString()))
  }

  /** Wraps a JavaScript value member's getter and listener registration. */
  fun <T> jsValue(contract: Contract<*, *, *>, member: String, read: () -> T, subscribe: ((T) -> Unit) -> () -> Unit): JSValueSource<T> =
    JSValueSource(contract.name, member, read, subscribe)
}
