@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

// A hand-written contract in the generator's Kotlin shape, for a `Value<string | undefined>` member, which the
// `samples` goldens do not have (the Swift tests' `Maybe`).

internal object Maybe : Contract<MaybeProvider, MaybeConsumer, MaybeFunctions>() {
  override val name: String = "Maybe"
  override val hash: String = "maybe-hash"
  override fun consumer(target: ConsumerTarget): MaybeConsumer = MaybeConsumer(target)
}

internal interface MaybeProvider {
  val note: ProvidedValue<String?>
}

internal class MaybeConsumer(private val target: ConsumerTarget) {
  val note: ConsumedValue<String?>
    get() = ContractCall.value(Maybe, "note", target, { it.note }, { it.note })
}

internal class MaybeFunctions(val note: JSValueSource<String?>)
