package com.gamitolab.contracts

import android.os.Handler
import android.os.Looper

/** Android's main thread. [MainThread] finds it by name, so the rest of the runtime imports no Android class. */
internal object AndroidMainThread : MainThreadPort {
  private val handler = Handler(Looper.getMainLooper())

  override fun isMainThread(): Boolean = Looper.getMainLooper().isCurrentThread

  override fun post(block: () -> Unit) {
    handler.post(block)
  }
}
