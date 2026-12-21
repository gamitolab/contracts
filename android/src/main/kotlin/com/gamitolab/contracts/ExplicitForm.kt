package com.gamitolab.contracts

// The explicit form, the only public place where the word for what hosts React appears.

/**
 * Something that hosts React and has an id: the receiver of the explicit form. The Android binding gives the base's
 * host type this form; the runtime declares only what it needs.
 */
interface ContractSurface {
  /** The id the providers inside it registered under. */
  val contractSurfaceId: String
}

/** The explicit form (resolution rule 1): only the provider registered under this id answers, active or not. */
fun <C> ContractSurface.consume(contract: Contract<*, C, *>): C = contract.consumer(ConsumerTarget.Named(contractSurfaceId))
