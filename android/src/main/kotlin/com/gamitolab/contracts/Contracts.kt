@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

/** Provide and consume contracts. Main thread only. */
object Contracts {
  /**
   * Provides [contract] with [provider] from the host. A later `provide` of the same contract replaces this one.
   * The returned handle withdraws it. Host providers survive a restart of the JavaScript runtime.
   */
  fun <P> provide(contract: Contract<P, *, *>, provider: P): Provision {
    val runtime = ContractRuntime.onMain(contract.name)
    return Provision(contract.name).also { it.attach(runtime, runtime.addHost(contract.name, provider).id) }
  }

  /** A consumer whose every call goes to whoever provides [contract] when the call is made. */
  fun <C> consume(contract: Contract<*, C, *>): C = contract.consumer(ConsumerTarget.AnyProvider)

  /** A consumer that reaches only the provider inside the surface [surface], active or not. */
  fun <C> consume(contract: Contract<*, C, *>, surface: String): C = contract.consumer(ConsumerTarget.Named(surface))
}

/** The handle of a provider: [withdraw] removes it; [setEnabled] stops or resumes its answers. Main thread only. */
class Provision internal constructor(
  internal val contract: String,
  /** The runtime that provides it, when JavaScript has a thread of its own. */
  internal val js: JSRuntime? = null,
) {
  /**
   * Null until the line is in the list: a provider registered from JavaScript's own thread joins it on a later turn,
   * before any call made through this handle.
   */
  private var line: Pair<ContractRuntime, Long>? = null

  internal fun attach(runtime: ContractRuntime, lineId: Long) {
    line = runtime to lineId
  }

  /** Removes the provider. Calling it again does nothing. */
  fun withdraw() {
    ContractRuntime.onMain(contract)
    line?.let { (runtime, id) -> runtime.remove(id) }
  }

  /** A disabled provider is skipped by every lookup until it is enabled again. */
  fun setEnabled(enabled: Boolean) {
    ContractRuntime.onMain(contract)
    line?.let { (runtime, id) -> runtime.setEnabled(id, enabled) }
  }
}
