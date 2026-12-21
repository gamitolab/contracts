@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * One JavaScript runtime and the thread it runs on.
 *
 * The registry, the host's providers and the relays live on main. JavaScript that also runs on main (Nitro UI) calls
 * them directly. JavaScript with a thread of its own (React Native) crosses here, in one of two queues: what
 * JavaScript asks of main, and what main asks of JavaScript. The library learns which of the two it is from the thread
 * JavaScript says hello from.
 *
 * A thread that waits for the other one serves the calls the other makes to it meanwhile. So a host call that React
 * answers by calling the host again works like a plain nested call, and two calls started at the same moment from both
 * sides cannot block each other. Main never waits without a limit: a call React has not answered in time fails with
 * `TimedOut`, and if React had not started it, it never runs.
 */
@InternalContractsApi
class JSRuntime private constructor(internal val generation: Long, private val wake: () -> Unit) {
  private enum class Side { MAIN, SCRIPT }

  private enum class State { WAITING, RUNNING, DONE }

  private class Call(val run: () -> Unit) {
    var state = State.WAITING
  }

  private val owner: Thread = Thread.currentThread()
  private val monitor = ReentrantLock()
  private val changed = monitor.newCondition()
  private val forMain = ArrayDeque<Call>()
  private val forScript = ArrayDeque<Call>()
  private var closed = false

  internal val isClosed: Boolean get() = monitor.withLock { closed }

  /** Whether the caller runs on this runtime's thread. */
  internal val isCurrent: Boolean get() = Thread.currentThread() === owner

  /** Runs [body] on main and waits for its result. Called on the JavaScript thread. */
  internal fun <R> onMain(body: () -> R): R = cross(Side.MAIN, scriptPatience, waitsForEnd = true, body)

  /** Runs [body] on main on a later turn, in order with the other calls of this thread. */
  internal fun postToMain(body: () -> Unit) = enqueue(Call(body), Side.MAIN)

  /** Runs [body] on the JavaScript thread and waits for its result. Called on main. */
  internal fun <R> onScript(body: () -> R): R = cross(Side.SCRIPT, hostPatience, waitsForEnd = false, body)

  /** Runs [body] on the JavaScript thread on a later turn, in order with main's other calls. */
  internal fun postToScript(body: () -> Unit) = enqueue(Call(body), Side.SCRIPT)

  /** Runs what main asked for. On the JavaScript thread, when [wake] made it call back. */
  internal fun drain() {
    while (true) finish(take(Side.SCRIPT) ?: return)
  }

  /** The runtime is going away: waits for it fail, nothing queued for it runs, and its lines leave the list. */
  internal fun end() {
    synchronized(Companion) { if (connected === this) connected = null }
    close()
    onMainInOrder { ContractRuntime.shared.runtimeEnded(generation) }
  }

  private fun close() = monitor.withLock {
    closed = true
    forScript.clear()
    changed.signalAll()
  }

  /** At once on main, otherwise after everything this runtime asked of main before. */
  private fun onMainInOrder(body: () -> Unit) = if (MainThread.isCurrent()) body() else postToMain(body)

  private fun queue(side: Side) = if (side == Side.MAIN) forMain else forScript

  private fun enqueue(call: Call, side: Side) {
    monitor.withLock {
      if (side == Side.SCRIPT && closed) return
      queue(side).addLast(call)
      changed.signalAll() // the other thread may be waiting for this one, and serves its calls then
    }
    when (side) {
      Side.MAIN -> MainThread.post { while (true) finish(take(Side.MAIN) ?: break) }
      Side.SCRIPT -> wake()
    }
  }

  private fun take(side: Side): Call? = monitor.withLock { queue(side).removeFirstOrNull()?.also { it.state = State.RUNNING } }

  private fun finish(call: Call) {
    call.run()
    monitor.withLock {
      call.state = State.DONE
      changed.signalAll()
    }
  }

  /**
   * Hands [body] to the other side and waits, serving this side's own queue. [waitsForEnd]: once the call runs, wait
   * for it without a limit (host code on main); otherwise the limit covers the whole call.
   */
  private fun <R> cross(side: Side, patience: Long, waitsForEnd: Boolean, body: () -> R): R {
    var result: Result<R>? = null
    val call = Call { result = runCatching(body) }
    enqueue(call, side)
    val mine = if (side == Side.MAIN) Side.SCRIPT else Side.MAIN
    var left = TimeUnit.MILLISECONDS.toNanos(patience)
    monitor.lock()
    try {
      while (call.state != State.DONE) {
        val next = take(mine)
        if (next != null) {
          monitor.unlock()
          try { finish(next) } finally { monitor.lock() }
          left = TimeUnit.MILLISECONDS.toNanos(patience)
          continue
        }
        // Host code that already runs is waited for; nothing else is worth waiting for once the runtime goes away.
        if (closed && (side == Side.SCRIPT || call.state == State.WAITING)) {
          queue(side).remove(call)
          throw Interruption(ContractFailureReason.RuntimeGone)
        }
        if (waitsForEnd && call.state == State.RUNNING) {
          changed.await()
        } else if (left <= 0) {
          queue(side).remove(call)
          throw Interruption(ContractFailureReason.TimedOut)
        } else {
          left = changed.awaitNanos(left)
        }
      }
    } finally {
      monitor.unlock()
    }
    return result!!.getOrThrow()
  }

  /** Why a wait ended without an answer; [ContractCore] names the contract and member. */
  internal class Interruption(val reason: ContractFailureReason) : RuntimeException(null, null, false, false)

  // Mirrors.

  private val mirrors = HashMap<RelayKey, ValueMirror<*>>()

  /** The mirror of one host value for this runtime, made on main the first time JavaScript uses it. */
  @Suppress("UNCHECKED_CAST")
  internal fun <T> mirror(value: ConsumedValue<T>): ValueMirror<T> {
    synchronized(mirrors) { mirrors[value.key] }?.let { return it as ValueMirror<T> }
    return onMain { synchronized(mirrors) { mirrors.getOrPut(value.key) { ValueMirror(value) } } as ValueMirror<T> }
  }

  companion object {
    /** How long main waits for a React provider's sync answer, below the 5 s after which Android reports an ANR. */
    internal const val DEFAULT_HOST_PATIENCE = 2_000L

    /** How long JavaScript waits for main to take a sync call. Once main runs it, JavaScript waits for its end. */
    internal const val DEFAULT_SCRIPT_PATIENCE = 10_000L

    @Volatile internal var hostPatience = DEFAULT_HOST_PATIENCE

    @Volatile internal var scriptPatience = DEFAULT_SCRIPT_PATIENCE

    private var connected: JSRuntime? = null
    private var lastGeneration = 0L

    /** The runtime that connected last and has not ended. */
    internal val current: JSRuntime? get() = synchronized(this) { connected }

    /**
     * JavaScript of a new runtime says hello from its thread. [wake] makes that thread call [drain], later and in
     * order; [tellJS] reports a surface to it. The runtime before it, if it is still open, ends.
     */
    internal fun connect(wake: () -> Unit, tellJS: ((String, Boolean) -> Unit)?): JSRuntime {
      val previous: JSRuntime?
      val runtime: JSRuntime
      synchronized(this) {
        lastGeneration += 1
        runtime = JSRuntime(lastGeneration, wake)
        previous = connected
        connected = runtime
      }
      previous?.close()
      runtime.onMainInOrder { ContractRuntime.shared.runtimeStarted(runtime.generation, tellJS) }
      return runtime
    }

    internal fun disconnectForTests() {
      synchronized(this) { connected.also { connected = null } }?.close()
    }
  }
}

/**
 * A host value as JavaScript on its own thread reads it: main writes each change here before it tells anyone, so
 * [read] answers with the latest value and does not wait for main. Made on main.
 */
internal class ValueMirror<T>(value: ConsumedValue<T>) {
  private var state: Result<T> = runCatching { value.current }
  private var last: Result<T>? = state.takeIf { it.isSuccess }
  private val listeners = LinkedHashMap<Long, (T) -> Unit>()
  private var nextToken = 0L

  init {
    value.follow(::receive)
  }

  @Synchronized fun read(): T = state.getOrThrow()

  /** Every change after this returns reaches [listener], on main. */
  @Synchronized fun add(listener: (T) -> Unit): Long = nextToken++.also { listeners[it] = listener }

  @Synchronized fun remove(token: Long) {
    listeners.remove(token)
  }

  @Synchronized private fun receive(next: Result<T>) {
    state = next
    if (next.isFailure) return
    val value = next.getOrThrow()
    if (last?.let { valuesEqual(it.getOrThrow(), value) } == true) return
    last = next
    listeners.values.toList().forEach { it(value) }
  }
}
