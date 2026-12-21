package com.gamitolab.contracts

/** Provide and consume contracts. Main thread only. */
object Contracts {
  /**
   * Provides [contract] with [provider] from the host. A later `provide` of the same contract replaces this one.
   * The returned handle withdraws it. Host providers survive a restart of the JavaScript runtime.
   */
  fun <P> provide(contract: Contract<P, *, *>, provider: P): Provision {
    val runtime = ContractRuntime.require(contract.name, null)
    runtime.checkMain(contract.name, null)
    val line = runtime.addHost(contract.name, provider)
    return Provision(runtime, contract.name, line.id)
  }

  /** A consumer whose every call goes to whoever provides [contract] when the call is made. */
  fun <C> consume(contract: Contract<*, C, *>): C = contract.consumer(ConsumerTarget.AnyProvider)
}

/** The handle of a provider: [withdraw] removes it; [setEnabled] stops or resumes its answers. Main thread only. */
class Provision internal constructor(private val runtime: ContractRuntime, private val contract: String, private val lineId: Long) {
  /** Removes the provider. Calling it again does nothing. */
  fun withdraw() {
    runtime.checkMain(contract, null)
    runtime.remove(lineId)
  }

  /** A disabled provider is skipped by every lookup until it is enabled again. */
  fun setEnabled(enabled: Boolean) {
    runtime.checkMain(contract, null)
    runtime.setEnabled(lineId, enabled)
  }
}
