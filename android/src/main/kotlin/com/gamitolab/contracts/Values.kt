package com.gamitolab.contracts

/**
 * A value the host owns and changes, exposed by a host provider for a `Value<T>` member.
 * Consumers on either side see each change once; an equal value notifies nobody.
 */
class ProvidedValue<T>(initial: T) {
  /** The current value. */
  var value: T = initial
    private set

  private val listeners = LinkedHashMap<Long, (T) -> Unit>()
  private var nextToken = 0L

  /**
   * Changes the value and notifies every listener once. Main thread only (`WrongThread` otherwise), before the
   * runtime is bound as well: it asks the main-thread check and binds nothing.
   */
  fun set(value: T) {
    if (ContractRuntime.mainThreadNow() == false) {
      throw ContractException("", null, ContractFailureReason.WrongThread, "ProvidedValue.set was called off the main thread.")
    }
    val changed = !valuesEqual(this.value, value)
    this.value = value
    if (changed) listeners.values.toList().forEach { it(value) }
  }

  /** Library use: registers a listener and returns what removes it. */
  internal fun addListener(listener: (T) -> Unit): () -> Unit {
    val token = nextToken++
    listeners[token] = listener
    return { listeners.remove(token) }
  }

  internal val listenerCount: Int get() = listeners.size
}

/**
 * A value read from whoever provides it now. It follows the provider: after a provider change, [current] reads the
 * new one and listeners are notified once with its value.
 */
class ConsumedValue<T> internal constructor(private val key: RelayKey, private val access: ValueAccess<T>) {
  /** The provider's value now. Main thread only. Throws [ContractException] when nobody provides it. */
  val current: T
    get() {
      val runtime = ContractRuntime.require(key.contract, key.member)
      runtime.checkMain(key.contract, key.member)
      return runtime.readValue(key, access)
    }

  /**
   * Calls [listener] on the main thread each time the value changes, and once when the provider changes. From
   * another thread the registration takes effect on the main thread (as the first entry into the library, it binds
   * there).
   */
  fun addListener(listener: (T) -> Unit): ValueSubscription = add(listener, javaScript = false)

  /** Library use: a listener that belongs to the JavaScript runtime and is dropped when that runtime goes away. */
  internal fun addJavaScriptListener(listener: (T) -> Unit): ValueSubscription = add(listener, javaScript = true)

  /**
   * Off the main thread the registration hops to it; a `remove` before it ran cancels it. A registration that fails
   * there (the binding refused, say) has no caller to reach and is dropped; the next entry binds.
   */
  private fun add(listener: (T) -> Unit, javaScript: Boolean): ValueSubscription {
    if (ContractRuntime.mainThreadNow() != false) {
      val runtime = ContractRuntime.require(key.contract, key.member)
      val token = runtime.addRelayListener(key, access, listener, javaScript)
      return ValueSubscription(key) { runtime.removeRelayListener(key, token) }
    }
    var cancelled = false
    var registered: Pair<ContractRuntime, Long>? = null
    ContractRuntime.postToMain(key.contract, key.member) {
      if (!cancelled) {
        try {
          val runtime = ContractRuntime.require(key.contract, key.member)
          registered = runtime to runtime.addRelayListener(key, access, listener, javaScript)
        } catch (_: Throwable) {
          // Nobody waits for the registration made off the main thread.
        }
      }
    }
    return ValueSubscription(key) {
      cancelled = true
      registered?.let { (runtime, token) -> runtime.removeRelayListener(key, token) }
    }
  }
}

/** Returned by `addListener`; [remove] stops the notifications. */
class ValueSubscription internal constructor(private val key: RelayKey, private val onRemove: () -> Unit) {
  private var removed = false

  /** Stops the notifications. Calling it again does nothing. From another thread, it takes effect on the main one. */
  fun remove() {
    if (ContractRuntime.mainThreadNow() == false) {
      ContractRuntime.postToMain(key.contract, key.member) { remove() }
      return
    }
    if (removed) return
    removed = true
    onRemove()
  }
}

/**
 * A value member provided from JavaScript, as the core adapter wraps it: [read] calls the stored getter, [subscribe]
 * registers one listener and returns what removes it. The runtime registers once, the first time a consumer uses
 * the value, keeps the last value it received, and releases it when the provider's line is removed.
 */
internal class JSValueSource<T>(
  val contract: String,
  val member: String,
  private val read: () -> T,
  private val subscribe: ((T) -> Unit) -> () -> Unit,
) {
  private var attached = false
  private var closed = false
  private var hasLast = false
  private var last: T? = null
  private var upstream: (() -> Unit)? = null
  private val listeners = LinkedHashMap<Long, (T) -> Unit>()
  private var nextToken = 0L

  @Suppress("UNCHECKED_CAST")
  fun current(): T {
    attach()
    return last as T
  }

  fun addListener(listener: (T) -> Unit): () -> Unit {
    attach()
    val token = nextToken++
    listeners[token] = listener
    return { listeners.remove(token) }
  }

  /** Stops for good. [callingJavaScript] false when the runtime is going away: its remove is not called. */
  fun close(callingJavaScript: Boolean) {
    closed = true
    val remove = upstream
    upstream = null
    listeners.clear()
    if (callingJavaScript) remove?.invoke()
  }

  private fun attach() {
    if (closed) throw ContractException(contract, member, ContractFailureReason.RuntimeGone)
    if (attached) return
    upstream = subscribe { receive(it) } // listen first, then read: no change between the two is lost
    attached = true
    if (!hasLast) {
      try {
        last = read()
        hasLast = true
      } catch (error: Throwable) {
        upstream?.invoke()
        upstream = null
        attached = false
        throw error
      }
    }
  }

  private fun receive(value: T) {
    if (closed) return
    if (hasLast && valuesEqual(last, value)) return
    hasLast = true
    last = value
    listeners.values.toList().forEach { it(value) }
  }
}

/** How a relay reaches a value member on either kind of provider. */
internal class ValueAccess<T>(
  val host: (Any?) -> ProvidedValue<T>,
  val js: (Any?) -> JSValueSource<T>,
)

/** One relay per (contract, member, target) with at least one listener. */
internal data class RelayKey(val contract: String, val member: String, val target: ConsumerTarget)

/**
 * Equality used before notifying: `==`, which is structural for the generated data classes, and byte by byte for a
 * top-level `ByteArray`. A `ByteArray` inside a generated data class compares by reference (Kotlin data class
 * equality), so such a value is delivered on every change, never dropped.
 */
internal fun valuesEqual(a: Any?, b: Any?): Boolean =
  if (a is ByteArray && b is ByteArray) a.contentEquals(b) else a == b
