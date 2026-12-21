package com.gamitolab.contracts

import nitroui.brownfield.SurfaceHost

// The explicit form on the base's hosts. Kotlin cannot add an interface to an existing class, so the base's
// common host type `SurfaceHost` (`SurfaceFragment`, `SurfaceHostView`) gets the same `consume` as `ContractSurface`.
// The base is not edited and knows nothing about contracts.

/** The explicit form (resolution rule 1) on a base host: only the provider registered under its id answers. */
fun <C> SurfaceHost.consume(contract: Contract<*, C, *>): C = contract.consumer(ConsumerTarget.Named(descriptor.id))
