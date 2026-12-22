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
 * `TimedOut`, and if React had not started it, it never runs. The time React itself waits for main does not count.
 */
@InternalContractsApi
class JSRuntime private constructor(
  internal val generation: Long,
  /** Whether JavaScript has a thread of its own. Otherwise it lives on main. */
  internal val hasOwnThread: Boolean,
  private val wake: () -> Unit,
  /** Calls JavaScript, for nothing but to know that it answers. Throws when it does not. */
  private val ping: (() -> Unit)?,
) {
  private enum class Side { MAIN, SCRIPT }

  private enum class State { WAITING, RUNNING, DONE }

  /** [isAwaited]: whether the thread that made it waits for its end, since [madeAt]. */
  private class Call(val isAwaited: Boolean = false, val run: () -> Unit) {
    val madeAt = System.nanoTime()
    var state = State.WAITING
  }

  /** False while a runtime with a thread of its own has only called from main. With the companion's lock held. */
  private var isThreadKnown = false

  /** Calls that JavaScript makes from main during a synchronous event, one inside another. Main only. */
  private var callsInEvent = 0

  private val monitor = ReentrantLock()
  private val changed = monitor.newCondition()
  private val forMain = ArrayDeque<Call>()
  private val forScript = ArrayDeque<Call>()
  private var closed = false

  internal val isClosed: Boolean get() = monitor.withLock { closed }

  /** Whether this runtime's JavaScript can run on the calling thread now. */
  internal val isCurrent: Boolean get() = if (MainThread.isCurrent()) !hasOwnThread || callsInEvent > 0 else caller === this

  /** Runs [body] on main and waits for its result. Called by JavaScript. */
  internal fun <R> onMain(body: () -> R): R =
    if (MainThread.isCurrent()) inEvent(body) else cross(Side.MAIN, scriptPatience, waitsForEnd = true, body)

  /**
   * Runs [body] on main on a later turn, in order with the other calls of this thread. What it throws is a failure of the
   * app, on a turn of its own, and never the answer of a call that main waits for.
   */
  internal fun postToMain(body: () -> Unit) {
    if (MainThread.isCurrent()) return inEvent(body)
    enqueue(Call(run = { try { body() } catch (error: Throwable) { MainThread.post { throw error } } }), Side.MAIN)
  }

  /**
   * JavaScript of a synchronous event calls from main itself: at once, after what its thread sent before the event. That
   * thread waits for the event, so all of it can call React back only here.
   */
  private inline fun <R> inEvent(body: () -> R): R {
    callsInEvent += 1
    try {
      drainMain()
      return body()
    } finally { callsInEvent -= 1 }
  }

  /** Runs [body] on the JavaScript thread and waits for its result. Called on main. */
  internal fun <R> onScript(body: () -> R): R = cross(Side.SCRIPT, hostPatience, waitsForEnd = false, body)

  /** Runs [body] on the JavaScript thread on a later turn, in order with main's other calls. */
  internal fun postToScript(body: () -> Unit) = enqueue(Call(run = body), Side.SCRIPT)

  /** Runs what main asked for. On the JavaScript thread, when [wake] made it call back. */
  internal fun drain() = serve(Side.SCRIPT)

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
      Side.MAIN -> MainThread.post(::drainMain)
      Side.SCRIPT -> wake()
    }
  }

  private fun drainMain() = serve(Side.MAIN)

  /**
   * Runs what the other side has asked for until now. Each call asks for a turn of its own, so what comes meanwhile has
   * one, and a flood of calls does not keep this thread.
   */
  private fun serve(side: Side) {
    repeat(monitor.withLock { queue(side).size }) { finish(take(side) ?: return) }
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
   * for it without a limit (host code on main); otherwise the limit covers the whole wait.
   */
  private fun <R> cross(side: Side, patience: Long, waitsForEnd: Boolean, body: () -> R): R {
    var result: Result<R>? = null
    val call = Call(isAwaited = true) { result = runCatching(body) }
    enqueue(call, side)
    val mine = if (side == Side.MAIN) Side.SCRIPT else Side.MAIN
    var deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(patience)
    monitor.lock()
    try {
      while (call.state != State.DONE) {
        // Host code that already runs is waited for; nothing else is worth waiting for once the runtime goes away.
        if (closed && (side == Side.SCRIPT || call.state == State.WAITING)) {
          queue(side).remove(call)
          throw Interruption(ContractFailureReason.RuntimeGone)
        }
        val isRunning = waitsForEnd && call.state == State.RUNNING
        // The limit does not run while the other side waits for this one.
        if (!isRunning && deadline - System.nanoTime() <= 0 && queue(mine).none { it.isAwaited }) {
          queue(side).remove(call)
          throw Interruption(ContractFailureReason.TimedOut)
        }
        val next = take(mine)
        when {
          next != null -> {
            finishUnlocked(next)
            if (next.isAwaited) deadline += System.nanoTime() - maxOf(next.madeAt, call.madeAt)
          }
          isRunning -> changed.await()
          else -> changed.awaitNanos(deadline - System.nanoTime())
        }
      }
      // What was sent before the answer comes before the answer, as when both sides share a thread.
      repeat(queue(mine).size) { finishUnlocked(take(mine) ?: return@repeat) }
      return result!!.getOrThrow()
    } finally {
      monitor.unlock()
    }
  }

  /** Runs [call] without the monitor, which this thread holds before and after. */
  private fun finishUnlocked(call: Call) {
    monitor.unlock()
    try { finish(call) } finally { monitor.lock() }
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
    private var isOwnThreadAnnounced = false

    /** The runtime that connected last and has not ended. */
    internal val current: JSRuntime? get() = synchronized(this) { connected }

    private val own = ThreadLocal<JSRuntime>()

    /**
     * The runtime whose JavaScript is calling. Off main it is the one that said hello on this thread, also after it
     * ended. On main it is the connected one: it lives there, or React Native runs it there for a synchronous event,
     * while its own thread waits.
     */
    internal val caller: JSRuntime?
      get() {
        if (MainThread.isCurrent()) return current
        own.get()?.let { return it }
        // A runtime that said hello from main: the first other thread its JavaScript calls from is its own.
        val runtime = synchronized(this) { connected?.takeIf { it.hasOwnThread && !it.isThreadKnown }?.also { it.isThreadKnown = true } }
        if (runtime != null) own.set(runtime)
        return runtime
      }

    /**
     * React Native says, before its JavaScript says hello, that JavaScript has a thread of its own. The hello alone does
     * not tell: the first use of a contract can be inside a synchronous event, which runs JavaScript on main.
     */
    internal fun announceOwnThread() = synchronized(this) { isOwnThreadAnnounced = true }

    /**
     * JavaScript of a new runtime says hello from its thread. [wake] makes that thread call [drain], later and in
     * order; [tellJS] reports a surface to it. The runtime before it, if it is still open, ends.
     */
    internal fun connect(wake: () -> Unit, tellJS: ((String, Boolean) -> Unit)?, ping: (() -> Unit)? = null): JSRuntime {
      val previous: JSRuntime?
      val runtime: JSRuntime
      synchronized(this) {
        lastGeneration += 1
        runtime = JSRuntime(lastGeneration, isOwnThreadAnnounced || !MainThread.isCurrent(), wake, ping)
        isOwnThreadAnnounced = false
        runtime.isThreadKnown = !MainThread.isCurrent()
        previous = connected
        connected = runtime
      }
      if (!MainThread.isCurrent()) own.set(runtime)
      previous?.close()
      runtime.onMainInOrder { ContractRuntime.shared.runtimeStarted(runtime.generation, tellJS) }
      return runtime
    }

    /**
     * JavaScript that lives on main can end without anybody telling: React Native says so, Nitro UI does not. The first
     * sign is an error that no provider raised. Ends the runtime if its JavaScript does not answer any more.
     */
    internal fun endIfGone(): Boolean {
      if (!MainThread.isCurrent()) return false
      val runtime = current?.takeIf { !it.hasOwnThread } ?: return false
      val ping = runtime.ping ?: return false
      if (runCatching(ping).isSuccess) return false
      runtime.end()
      return true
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
