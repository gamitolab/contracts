@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

/** Who hears the changes of one value, in the order they were added. Main thread only. */
internal class Listeners<T> {
  private class Entry<T>(val javaScript: Boolean, val call: (T) -> Unit)

  private val entries = LinkedHashMap<Long, Entry<T>>()
  private var nextToken = 0L
  private var changes = 0L

  val isEmpty: Boolean get() = entries.isEmpty()

  /** [javaScript] null counts both kinds. */
  fun count(javaScript: Boolean? = null): Int = entries.values.count { javaScript == null || it.javaScript == javaScript }

  fun add(javaScript: Boolean = false, listener: (T) -> Unit): Long = nextToken++.also { entries[it] = Entry(javaScript, listener) }

  fun remove(token: Long) {
    entries.remove(token)
  }

  fun removeJavaScript() {
    entries.values.removeAll { it.javaScript }
  }

  fun clear() = entries.clear()

  /**
   * Tells everyone about a change. One that is removed meanwhile hears nothing. One of them can change the value again:
   * everyone has heard the newer value when that returns, so nobody hears this one after it.
   */
  fun tell(value: T) {
    val change = ++changes
    for ((token, entry) in entries.toList()) {
      if (change != changes) return
      if (token in entries) entry.call(value)
    }
  }
}

/**
 * A value the host owns and changes, exposed by a host provider for a `Value<T>` member.
 * Consumers on either side see each change once; an equal value notifies nobody.
 */
class ProvidedValue<T>(initial: T) {
  /** The current value. */
  var value: T = initial
    private set

  private val listeners = Listeners<T>()

  /**
   * Changes the value and notifies every listener once. Main thread only (`WrongThread` otherwise).
   */
  fun set(value: T) {
    if (!MainThread.isCurrent()) {
      throw ContractException("", null, ContractFailureReason.WrongThread, "ProvidedValue.set was called off the main thread.")
    }
    val changed = !valuesEqual(this.value, value)
    this.value = value
    if (changed) listeners.tell(value)
  }

  /** Library use: registers a listener and returns what removes it. */
  internal fun addListener(listener: (T) -> Unit): () -> Unit {
    val token = listeners.add(listener = listener)
    return { listeners.remove(token) }
  }

  internal val listenerCount: Int get() = listeners.count()
}

/**
 * A value read from whoever provides it now. It follows the provider: after a provider change, [current] reads the
 * new one and listeners are notified once with its value.
 */
class ConsumedValue<T> internal constructor(internal val key: RelayKey, private val access: ValueAccess<T>) {
  /** The provider's value now. Main thread only. Throws [ContractException] when nobody provides it. */
  val current: T
    get() = ContractRuntime.onMain(key.contract, key.member).readValue(key, access)

  /**
   * Calls [listener] on the main thread each time the value changes, and once when the provider changes. From
   * another thread the registration takes effect on the main thread.
   */
  fun addListener(listener: (T) -> Unit): ValueSubscription = add(listener, javaScript = false)

  /** Library use: a listener that belongs to the JavaScript runtime and is dropped when that runtime goes away. */
  internal fun addJavaScriptListener(listener: (T) -> Unit): ValueSubscription = add(listener, javaScript = true)

  /**
   * Tells [follower] what [current] gives now each time it may have changed, a lost provider included, until the
   * JavaScript runtime goes away. For the mirror of a runtime with its own thread.
   */
  internal fun follow(follower: (Result<T>) -> Unit) = ContractRuntime.shared.followRelay(key, access, follower)

  /**
   * Off the main thread the registration hops to it; a `remove` before it ran cancels it.
   */
  private fun add(listener: (T) -> Unit, javaScript: Boolean): ValueSubscription {
    fun register(): () -> Unit {
      val runtime = ContractRuntime.shared
      val token = runtime.addRelayListener(key, access, listener, javaScript)
      return { runtime.removeRelayListener(key, token) }
    }
    if (MainThread.isCurrent()) return ValueSubscription(register())
    var cancelled = false
    var registered: (() -> Unit)? = null
    MainThread.post { if (!cancelled) registered = register() }
    return ValueSubscription {
      cancelled = true
      registered?.invoke()
    }
  }
}

/** Returned by `addListener`; [remove] stops the notifications. */
class ValueSubscription internal constructor(private val onRemove: () -> Unit) {
  private var removed = false

  /** Stops the notifications. Calling it again does nothing. From another thread, it takes effect on the main one. */
  fun remove() {
    if (!MainThread.isCurrent()) return MainThread.post { remove() }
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
@InternalContractsApi
class JSValueSource<T>(
  private val js: JSRuntime?,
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
  private val listeners = Listeners<T>()

  @Suppress("UNCHECKED_CAST")
  fun current(): T {
    attach()
    return last as T
  }

  fun addListener(listener: (T) -> Unit): () -> Unit {
    attach()
    val token = listeners.add(listener = listener)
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
    upstream = subscribe { value -> if (MainThread.isCurrent()) receive(value) else (js?.let { it::postToMain } ?: MainThread::post)({ receive(value) }) } // listen first, then read: no change between the two is lost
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
    listeners.tell(value)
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
