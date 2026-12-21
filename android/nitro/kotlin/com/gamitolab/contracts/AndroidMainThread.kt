package com.gamitolab.contracts

import android.os.Handler
import android.os.Looper

/**
 * The Android main-thread port (`MainThreadPort`). It needs only the platform, not the base, so it lives
 * in the Android library, outside the JVM-tested runtime (`../src/main/kotlin` imports no Android class).
 * [BaseBinding] passes it to `ContractRuntime.bind` together with the base's activity and lifecycle ports.
 */
internal object AndroidMainThread : MainThreadPort {
  private val handler = Handler(Looper.getMainLooper())

  override fun isMainThread(): Boolean = Looper.getMainLooper().isCurrentThread

  override fun post(block: () -> Unit) {
    handler.post(block)
  }
}
