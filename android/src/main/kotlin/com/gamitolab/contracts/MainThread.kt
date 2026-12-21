package com.gamitolab.contracts

/** The platform's main thread, where the registry and the host's providers live. */
internal interface MainThreadPort {
  fun isMainThread(): Boolean

  /** Runs [block] on the main thread later, in the order of the posts. */
  fun post(block: () -> Unit)
}

/**
 * The main thread of this process. The Android one is found by name, so this runtime imports no Android class and its
 * tests run on the JVM; the library's consumer rules keep that name.
 */
internal object MainThread {
  const val ANDROID = "com.gamitolab.contracts.AndroidMainThread"

  @Volatile var port: MainThreadPort? = null

  private val android: MainThreadPort by lazy { Class.forName(ANDROID).getField("INSTANCE").get(null) as MainThreadPort }

  private val current: MainThreadPort get() = port ?: android

  fun isCurrent(): Boolean = current.isMainThread()

  fun post(block: () -> Unit) = current.post(block)
}
