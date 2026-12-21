package com.gamitolab.contracts

/**
 * A contract token. The generator emits one `object` per contract, for example
 * `object Shop : Contract<ShopProvider, ShopConsumer, ShopFunctions>()`.
 *
 * @param P what the host implements to provide it
 * @param C what consuming it returns
 * @param F the functions JavaScript provides, as Kotlin functions (library use only)
 */
abstract class Contract<P, C, F> {
  /** The contract's name as written in the contract file. */
  abstract val name: String

  /** The binary's hash of the contract. */
  abstract val hash: String

  /** A consumer whose every call goes to whoever `target` resolves to at the time of the call. */
  abstract fun consumer(target: ConsumerTarget): C

  override fun toString(): String = name
}

/** Who a consumer's calls go to. */
sealed class ConsumerTarget {
  /** Whoever provides the contract when the call is made (resolution rules 2 to 4). */
  data object AnyProvider : ConsumerTarget()

  /** The provider registered under one id, and nobody else (the explicit form, resolution rule 1). */
  data class Named(val id: String) : ConsumerTarget()
}
