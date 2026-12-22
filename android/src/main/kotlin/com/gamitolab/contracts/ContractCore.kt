@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.Continuation
import kotlinx.coroutines.suspendCancellableCoroutine

/** What the generated Nitro adapters call. JavaScript reaches these from its own thread, which may be main. */
@InternalContractsApi
object ContractCore {
  // JavaScript's thread.

  /**
   * JavaScript says hello, before its first consume or provide. [wake] makes it call [drain] later, on its own thread;
   * JavaScript that runs on main is never woken. [surfaceChanged] tells it which surfaces are active. [ping] calls it at
   * once, and throws when it is not there any more.
   */
  fun connect(wake: () -> Unit, surfaceChanged: ((String, Boolean) -> Unit)? = null, ping: (() -> Unit)? = null) {
    JSRuntime.connect(wake, surfaceChanged, ping)
  }

  /** JavaScript runs what main asked of it. */
  fun drain() {
    JSRuntime.caller?.drain()
  }

  /** The runtime whose JavaScript is calling, for the calls its provider will get. Null when it lives on main. */
  fun scriptThread(): JSRuntime? = JSRuntime.caller?.takeIf { it.hasOwnThread }

  /** [scriptThread] for a call, which names itself when no JavaScript runs on this thread. */
  private fun script(contract: String, member: String?): JSRuntime? {
    val js = scriptThread()
    if (js == null && !MainThread.isCurrent()) throw ContractException(contract, member, ContractFailureReason.WrongThread)
    return js
  }

  private inline fun <R> interruptible(contract: String, member: String?, body: () -> R): R = try {
    body()
  } catch (interruption: JSRuntime.Interruption) {
    throw ContractException(contract, member, interruption.reason)
  }

  /** Where the failure of a call that nobody waits for goes: the system error stream, which Android logs. */
  @Volatile var report: (ContractException) -> Unit = { System.err.println("[${it.contract}] a call without an answer failed: ${it.message}") }

  // JavaScript to native.

  /** A JavaScript call that waits for its answer: [body] runs on main. On main already, directly. */
  fun <R> fromJS(contract: Contract<*, *, *>, member: String?, body: () -> R): R {
    val js = script(contract.name, member) ?: return body()
    return interruptible(contract.name, member) { js.onMain(body) }
  }

  /**
   * A JavaScript call without an answer. On main it runs at once and its failure throws; from JavaScript's own thread
   * it is posted to main in order, and a failure is reported, since nobody waits for it.
   */
  fun sendFromJS(contract: Contract<*, *, *>, member: String, body: () -> Unit) {
    val js = script(contract.name, member) ?: return body()
    js.postToMain { reporting(contract, member, body) }
  }

  /** A value read by JavaScript: directly on main, from the runtime's mirror on JavaScript's own thread. */
  fun <T> readFromJS(value: ConsumedValue<T>): T {
    val js = script(value.key.contract, value.key.member) ?: return value.current
    return mirror(value, js).read()
  }

  /**
   * A value listener of JavaScript, dropped when the runtime goes away. From JavaScript's own thread it hears every
   * change after this returns; JavaScript reads the value after it registers, so no change is lost in between.
   */
  fun <T> listenFromJS(value: ConsumedValue<T>, listener: (T) -> Unit): JSListener {
    val js = script(value.key.contract, value.key.member) ?: return JSListener(value.addJavaScriptListener(listener)::remove)
    if (js.isClosed) return JSListener { } // nothing changes any more for a runtime that ended
    val mirror = mirror(value, js)
    val token = mirror.add(listener)
    return JSListener { mirror.remove(token) }
  }

  private fun <T> mirror(value: ConsumedValue<T>, js: JSRuntime): ValueMirror<T> =
    interruptible(value.key.contract, value.key.member) { js.mirror(value) }

  // Native to JavaScript.

  /** A call into a JavaScript function that waits for its answer. [body] runs on JavaScript's thread: this one, or [js]. */
  fun <R> callJS(js: JSRuntime?, contract: Contract<*, *, *>, member: String, body: () -> R): R = try {
    if (js == null || js.isCurrent) body() else interruptible(contract.name, member) { js.onScript(body) }
  } catch (error: Throwable) {
    throw providerFailed(contract, member, error)
  }

  /**
   * A call into a JavaScript function without an answer: at once when JavaScript runs on this thread, otherwise posted
   * to its thread in order.
   */
  fun sendToJS(js: JSRuntime?, contract: Contract<*, *, *>, member: String, body: () -> Unit) {
    if (js == null || js.isCurrent) return callJS(null, contract, member, body)
    js.postToScript { reporting(contract, member, body) }
  }

  /**
   * A call into a JavaScript function that returns a Promise. [start] runs on JavaScript's thread, this one or [js], and
   * calls it; so does what it then hands to the [JSAnswer], because only that thread may read a buffer of JavaScript.
   * React is not asked when the caller has been cancelled before its turn comes.
   */
  suspend fun <R> awaitJS(js: JSRuntime?, contract: Contract<*, *, *>, member: String, start: (JSAnswer<R>) -> Unit): R = try {
    suspendCancellableCoroutine { caller ->
      val answer = JSAnswer(caller)
      val begin = { if (caller.isActive) try { start(answer) } catch (error: Throwable) { answer.reject(error) } }
      if (js == null || js.isCurrent) begin() else js.postToScript(begin)
    }
  } catch (error: Throwable) {
    throw providerFailed(contract, member, error)
  }

  private fun reporting(contract: Contract<*, *, *>, member: String, body: () -> Unit) {
    try {
      body()
    } catch (error: Throwable) {
      report(providerFailed(contract, member, error))
    }
  }

  // Consume and provide.

  /** JavaScript consumes [contract] with the bundle's hash. A mismatch throws `ContractMismatch` with both hashes. */
  fun checkConsume(contract: Contract<*, *, *>, bundleHash: String) {
    if (bundleHash != contract.hash) throw mismatch(contract, bundleHash)
  }

  private fun mismatch(contract: Contract<*, *, *>, bundleHash: String) =
    ContractException(contract.name, null, ContractFailureReason.ContractMismatch(bundleHash, contract.hash))

  /**
   * JavaScript provides [contract]: adds a React line for [scope] (null: module level) in the runtime that provides it.
   * A hash mismatch stores a refused line, so later consumers fail with `ContractMismatch`, and throws. From
   * JavaScript's own thread the line is added on a later main turn, before anything JavaScript asks of main afterwards.
   */
  fun <F> provideFromJS(contract: Contract<*, *, F>, bundleHash: String, functions: F, scope: String?, enabled: Boolean): Provision {
    val refusal = if (bundleHash == contract.hash) null else ContractFailureReason.ContractMismatch(bundleHash, contract.hash)
    val js = script(contract.name, null)
    val caller = JSRuntime.caller
    val provision = Provision(contract.name, js)
    val add = {
      // A runtime that has ended provides nothing: its line would hide the ones that do answer.
      if (caller != null && !caller.isClosed) {
        val runtime = ContractRuntime.shared
        val line = if (refusal != null) runtime.addRefused(contract.name, functions, scope, refusal) else runtime.addReact(contract.name, functions, scope, enabled)
        provision.attach(runtime, line.id)
      }
    }
    if (js == null) add() else js.postToMain(add)
    if (refusal != null) throw mismatch(contract, bundleHash)
    return provision
  }

  /** JavaScript turns its provider on or off, from its thread. */
  fun setEnabled(provision: Provision, enabled: Boolean) = onRegistration(provision, "setEnabled") { provision.setEnabled(enabled) }

  /** JavaScript withdraws its provider, from its thread. */
  fun withdraw(provision: Provision) = onRegistration(provision, "withdraw") { provision.withdraw() }

  /** In order with the call that provided it. A runtime that ended took its lines with it: nothing is left to do. */
  private fun onRegistration(provision: Provision, member: String, body: () -> Unit) {
    val js = provision.js
    if (js != null) {
      if (!js.isClosed) js.postToMain(body)
    } else if (script(provision.contract, member) == null) {
      body()
    }
  }

  /**
   * A value member provided from JavaScript: [read] is the getter, [subscribe] registers the one listener and returns
   * its remover; both run on JavaScript's thread. With a thread of its own ([js]), JavaScript starts the value here,
   * while it provides, so the host reads a cached value and never waits for it. In a synchronous event that thread waits
   * for main, so the host's first read starts it.
   */
  fun <T> jsValue(js: JSRuntime?, contract: Contract<*, *, *>, member: String, read: () -> T, subscribe: ((T) -> Unit) -> () -> Unit): JSValueSource<T> {
    val source = JSValueSource(
      js,
      contract.name,
      member,
      read = { callJS(js, contract, member, read) },
      subscribe = { onChange -> callJS(js, contract, member) { subscribe(onChange) } },
    )
    // A provider whose first value cannot be read yet starts at the host's first read, as on main.
    if (js != null && !MainThread.isCurrent()) runCatching { source.current() }
    return source
  }

  // Nitro 0.37. It cannot hand JavaScript a native listener, and on iOS an error cannot leave a synchronous JavaScript
  // function. So a failure comes back as text, and JavaScript says that a value changed.

  /** The value a JavaScript function answered with, or its failure thrown. */
  fun <T : Any> unwrap(value: T?, error: String?): T {
    check(error)
    return value ?: throw IllegalStateException("It answered without a value.")
  }

  /** Throws the failure a JavaScript function returned, if any. */
  fun check(error: String?) {
    if (error != null) throw IllegalStateException(error)
  }

  /** [jsValue] for a value whose changes JavaScript announces through [changes]. */
  fun <T> jsValue(js: JSRuntime?, contract: Contract<*, *, *>, member: String, changes: ValueChanges, read: () -> T): JSValueSource<T> =
    jsValue(js, contract, member, read) { onChange -> changes.follow(member) { runCatching(read).onSuccess(onChange) } }

  // Failures.

  /** The typed failure for an error a JavaScript provider raised (the payload when the marker is present). */
  fun providerFailed(contract: Contract<*, *, *>, member: String, error: Throwable): ContractException {
    if (error is ContractException) return error
    val text = error.message ?: error.toString()
    if (Wire.parse(text) == null && JSRuntime.endIfGone()) return ContractException(contract.name, member, ContractFailureReason.RuntimeGone)
    return Wire.fromJavaScript(contract.name, member, text)
  }

  /**
   * The typed failure for an error a host provider raised: `ProviderFailed` with its own message, never read for the
   * marker, which only errors that crossed from JavaScript carry. A `ContractException` passes through unchanged.
   */
  fun hostProviderFailed(contract: Contract<*, *, *>, member: String, error: Throwable): Throwable {
    if (error is ContractException) return error
    return ContractException(contract.name, member, ContractFailureReason.ProviderFailed(error.message ?: error.toString()))
  }
}

/**
 * The values of one React provider that JavaScript announces changes of. Called on JavaScript's thread; the listener of
 * a value may be removed from main.
 */
@InternalContractsApi
class ValueChanges {
  private val listeners = ConcurrentHashMap<String, () -> Unit>()

  /** Calls [listener] each time [member] changes, until the returned function runs. */
  internal fun follow(member: String, listener: () -> Unit): () -> Unit {
    listeners[member] = listener
    return { listeners.remove(member) }
  }

  fun changed(member: String) {
    listeners[member]?.invoke()
  }
}

/** What a React provider's Promise settles with: the first outcome counts, on whatever thread it comes. */
@InternalContractsApi
class JSAnswer<R> internal constructor(private val caller: Continuation<R>) {
  private val settled = AtomicBoolean()

  /** [value] turns what JavaScript settled with into the app's type, here and now. */
  fun resolve(value: () -> R) = settle(runCatching(value))

  fun reject(error: Throwable) = settle(Result.failure(error))

  private fun settle(outcome: Result<R>) {
    if (settled.compareAndSet(false, true)) caller.resumeWith(outcome)
  }
}

/** A value listener JavaScript registered, removed from JavaScript's thread. */
@InternalContractsApi
class JSListener(private val onRemove: () -> Unit) {
  fun remove() = onRemove()
}
