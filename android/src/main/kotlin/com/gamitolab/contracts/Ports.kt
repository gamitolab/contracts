package com.gamitolab.contracts

// THE PORTS: what the Android binding (`nitro/kotlin`) binds to the base and to the platform. Everything here is
// internal; the Android library compiles this runtime into the same Gradle module and calls `ContractRuntime.bind` once, at the first entry.
// Unit tests bind fakes. Nothing in this runtime imports the base, Nitro or Android framework classes.

/** Removes a listener a port registered. Calling it twice is harmless. */
internal fun interface PortSubscription {
  fun remove()
}

/** The platform's main thread. Android: `Looper.getMainLooper().isCurrentThread` and a main `Handler`. */
internal interface MainThreadPort {
  /** True on the thread that runs JavaScript and the list (the main thread). */
  fun isMainThread(): Boolean

  /** Runs `block` on the main thread later, in order. Used to start Promise members called from other threads. */
  fun post(block: () -> Unit)
}

/** One surface's activity as the base reports it (`SurfaceActivity`). */
internal data class SurfaceActivityState(val isActive: Boolean, val activatedAt: Long)

/** Surface activity with frozen activation order: `BrownfieldRuntime.activity(surfaceId)`. */
internal interface SurfaceActivityPort {
  /** The surface's activity now, or null when the base does not know that id. Main thread. */
  fun activity(surfaceId: String): SurfaceActivityState?

  /** Called on the main thread after any surface's activity changed (`onSurfaceActivityChanged`). */
  fun addListener(listener: (surfaceId: String) -> Unit): PortSubscription
}

/** Runtime lifecycle with several subscribers. */
internal interface RuntimeLifecyclePort {
  /** The base's runtime generation now (`BrownfieldRuntime.generation`). Main thread. */
  val generation: Long

  /** Registers for `onRuntimeWillDestroy` and `onRuntimeReady`, delivered on the main thread in order. */
  fun addListener(listener: RuntimeLifecycleListener): PortSubscription
}

/** Receives the base's runtime signals (the base's `BrownfieldRuntimeListener`). */
internal interface RuntimeLifecycleListener {
  /** The runtime of `generation` is about to be destroyed; JavaScript is still alive. */
  fun onRuntimeWillDestroy(generation: Long)

  /** A new runtime of `generation` evaluated the app bundle. */
  fun onRuntimeReady(generation: Long)
}

/** The three ports, bound together. */
internal class RuntimePorts(
  val mainThread: MainThreadPort,
  val surfaceActivity: SurfaceActivityPort,
  val lifecycle: RuntimeLifecyclePort,
)
