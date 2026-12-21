package com.gamitolab.contracts

/**
 * The activity and lifecycle ports as one object fed by the base. The Android binding
 * (`nitro/kotlin/.../BaseBinding.kt`) forwards the base's `BrownfieldRuntimeListener` callbacks to [surfaceChanged],
 * [runtimeWillDestroy] and [runtimeReady], and reads activity and generation through the two functions. Everything else
 * is here, on the plain JVM, so it is unit-tested with fakes of the base (the base's own classes need Android).
 * Main thread, like the base's callbacks.
 */
internal class BaseSignals(
  private val readActivity: (surfaceId: String) -> SurfaceActivityState?,
  private val readGeneration: () -> Long,
) : SurfaceActivityPort, RuntimeLifecyclePort {
  private val activityListeners = ArrayList<(String) -> Unit>()
  private val lifecycleListeners = ArrayList<RuntimeLifecycleListener>()

  override fun activity(surfaceId: String): SurfaceActivityState? = readActivity(surfaceId)

  override val generation: Long get() = readGeneration()

  override fun addListener(listener: (surfaceId: String) -> Unit): PortSubscription {
    val entry: (String) -> Unit = { listener(it) } // one entry per subscription, even for the same function
    activityListeners += entry
    return PortSubscription { activityListeners.remove(entry) }
  }

  override fun addListener(listener: RuntimeLifecycleListener): PortSubscription {
    val entry = object : RuntimeLifecycleListener by listener {}
    lifecycleListeners += entry
    return PortSubscription { lifecycleListeners.remove(entry) }
  }

  /** The base: what `activity(surfaceId)` returns changed (null once no host holds the id). */
  fun surfaceChanged(surfaceId: String) = activityListeners.toList().forEach { it(surfaceId) }

  /** The base: the runtime of [generation] is about to be destroyed; JavaScript is still alive. */
  fun runtimeWillDestroy(generation: Long) = lifecycleListeners.toList().forEach { it.onRuntimeWillDestroy(generation) }

  /** The base: a runtime of [generation] evaluated the app bundle. */
  fun runtimeReady(generation: Long) = lifecycleListeners.toList().forEach { it.onRuntimeReady(generation) }
}
