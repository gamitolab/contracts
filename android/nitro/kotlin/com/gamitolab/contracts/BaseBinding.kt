package com.gamitolab.contracts

import android.os.Looper
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.SurfaceActivity

/**
 * THE ANDROID BINDING: the runtime's ports bound to the base's real signals (`nitroui.brownfield`) and to
 * the platform's main thread ([AndroidMainThread]). Lives in the Android library only (`nitro/kotlin`); the JVM-tested
 * runtime (`src/main/kotlin`) never imports the base.
 *
 * `ContractRuntime` finds this object by name (`ContractRuntime.BINDER`) at the first entry into the library and calls
 * its static functions, which the library's consumer rules keep: [isMainThread], then, on the main thread only and
 * under its lock, [bind]; a call that may be made from any thread (a Promise member, say) made off the main thread
 * before anything is bound goes through [post] and binds on the main thread. The object is inert: loading it on any
 * thread binds nothing, so a first entry off the main thread leaves it usable for the next one. Binding before `BrownfieldRuntime.configure` is safe (it only reads and adds
 * a listener), so a host may provide in `Application.onCreate` before it configures the runtime.
 */
internal object BaseBinding {
  /** Whether the caller runs on the main thread: the platform's Looper only, never the base. */
  @JvmStatic fun isMainThread(): Boolean = Looper.getMainLooper().isCurrentThread

  /** Runs [block] on a later main-thread turn, in order with the bound port's posts (the same Handler). Binds nothing. */
  @JvmStatic fun post(block: Runnable) {
    AndroidMainThread.post { block.run() }
  }

  /** Binds once; later calls do nothing. Main thread (the base's `addListener` checks it). */
  @JvmStatic fun bind() {
    if (ContractRuntime.current() != null) return
    val signals = BaseSignals(
      readActivity = { id -> BrownfieldRuntime.activity(id)?.let { SurfaceActivityState(it.isActive, it.activatedAt) } },
      readGeneration = { BrownfieldRuntime.generation },
    )
    BrownfieldRuntime.addListener(
      object : BrownfieldRuntimeListener {
        override fun onRuntimeWillDestroy(generation: Long) = signals.runtimeWillDestroy(generation)

        override fun onRuntimeReady(generation: Long) = signals.runtimeReady(generation)

        override fun onSurfaceActivityChanged(surfaceId: String, activity: SurfaceActivity?) = signals.surfaceChanged(surfaceId)
      },
    )
    ContractRuntime.bind(RuntimePorts(AndroidMainThread, signals, signals))
  }
}
