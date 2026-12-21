package com.gamitolab.contracts

import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import kotlin.concurrent.thread

/** The test thread is the main thread; posted blocks wait in a queue until [drain]. */
internal class FakeMainThread : MainThreadPort {
  private val main: Thread = Thread.currentThread()
  private val queue = ArrayDeque<() -> Unit>()

  override fun isMainThread(): Boolean = Thread.currentThread() === main

  override fun post(block: () -> Unit) {
    synchronized(queue) { queue.addLast(block) }
  }

  /** Runs every posted block on the calling (main) thread. */
  fun drain() {
    while (true) {
      val next = synchronized(queue) { queue.removeFirstOrNull() } ?: return
      next()
    }
  }
}

internal class FakeSurfaceActivity : SurfaceActivityPort {
  private val states = HashMap<String, SurfaceActivityState>()
  private val listeners = ArrayList<(String) -> Unit>()

  override fun activity(surfaceId: String): SurfaceActivityState? = states[surfaceId]

  override fun addListener(listener: (surfaceId: String) -> Unit): PortSubscription {
    listeners += listener
    return PortSubscription { listeners -= listener }
  }

  /** Sets a surface's state and notifies, like the base after a lifecycle callback. */
  fun set(surfaceId: String, isActive: Boolean, activatedAt: Long) {
    states[surfaceId] = SurfaceActivityState(isActive, activatedAt)
    listeners.toList().forEach { it(surfaceId) }
  }

  val listenerCount: Int get() = listeners.size
}

internal class FakeLifecycle : RuntimeLifecyclePort {
  override var generation: Long = 1
  private val listeners = ArrayList<RuntimeLifecycleListener>()

  override fun addListener(listener: RuntimeLifecycleListener): PortSubscription {
    listeners += listener
    return PortSubscription { listeners -= listener }
  }

  /**
   * A restart as the base does it: "will destroy" for the old generation, the new runtime is
   * created (the generation increments), the bundle evaluates (module-level provides run here), then ready.
   */
  fun restart() {
    willDestroy()
    created()
    ready()
  }

  fun willDestroy() = listeners.toList().forEach { it.onRuntimeWillDestroy(generation) }

  fun created() {
    generation += 1
  }

  fun ready() = listeners.toList().forEach { it.onRuntimeReady(generation) }
}

/** A bound runtime with fakes, fresh per test. */
internal class Harness {
  val main = FakeMainThread()
  val activity = FakeSurfaceActivity()
  val lifecycle = FakeLifecycle()
  val runtime: ContractRuntime = run {
    ContractRuntime.unbindForTests() // a fresh list per test; `bind` itself keeps the lines it has
    ContractRuntime.bind(RuntimePorts(main, activity, lifecycle))
  }
}

/** Runs [block] on another thread and returns what it threw, if anything. */
internal fun offMain(block: () -> Unit): Throwable? {
  var failure: Throwable? = null
  thread { try { block() } catch (error: Throwable) { failure = error } }.join()
  return failure
}

/** The outcome of a suspend call started with [launch]; null while it has not finished. */
internal class Pending<T> {
  @Volatile var result: Result<T>? = null
  val value: T get() = result!!.getOrThrow()
  val failure: Throwable? get() = result!!.exceptionOrNull()
}

/** Starts a suspend block with `kotlin.coroutines` only (no kotlinx). */
internal fun <T> launch(block: suspend () -> T): Pending<T> {
  val outcome = Pending<T>()
  block.startCoroutine(Continuation(EmptyCoroutineContext) { outcome.result = it })
  return outcome
}

// Builders for the generated contracts of the `samples` golden set.

internal fun ordersFunctions(showOrder: (String) -> Boolean): OrdersFunctions = OrdersFunctions(showOrder = showOrder)

internal fun backHandlerFunctions(handleBack: () -> Boolean): BackHandlerFunctions = BackHandlerFunctions(handleBack = handleBack)

/** A JavaScript value member whose getter and listener are plain Kotlin, as the adapter would wrap them. */
internal class FakeJsValue<T>(initial: T) {
  var value: T = initial
  val listeners = ArrayList<(T) -> Unit>()
  var reads = 0
  var subscriptions = 0

  fun source(contract: Contract<*, *, *>, member: String): JSValueSource<T> =
    ContractCore.jsValue(contract, member, read = { reads += 1; value }, subscribe = { onChange ->
      subscriptions += 1
      listeners += onChange
      val remove: () -> Unit = { listeners -= onChange }
      remove
    })

  /** What the JS runtime does after a commit where the value changed. */
  fun change(next: T) {
    value = next
    listeners.toList().forEach { it(next) }
  }
}

internal fun loyaltyFunctions(points: JSValueSource<Double>, redeem: suspend (String) -> Unit = {}): LoyaltyFunctions =
  LoyaltyFunctions(points = points, redeem = redeem)

internal class HostLoyalty(initial: Double) : LoyaltyProvider {
  override val points = ProvidedValue(initial)
  var redeemed = ArrayList<String>()
  var redeemThread: Thread? = null

  override suspend fun redeem(code: String) {
    redeemThread = Thread.currentThread()
    redeemed += code
  }
}

internal class HostOrders(private val answer: Boolean = true) : OrdersProvider {
  var calls = 0

  override fun showOrder(id: String): Boolean {
    calls += 1
    return answer
  }
}

/**
 * A dispatcher like nitro-core's `Promise.async` scope (`Dispatchers.Default`): every resume runs on its own worker
 * thread, and the threads it ran on are recorded.
 */
internal class WorkerInterceptor : kotlin.coroutines.AbstractCoroutineContextElement(kotlin.coroutines.ContinuationInterceptor),
  kotlin.coroutines.ContinuationInterceptor {
  private val executor = java.util.concurrent.Executors.newSingleThreadExecutor { Thread(it, "fake-worker").apply { isDaemon = true } }
  val worker: Thread = executor.submit<Thread> { Thread.currentThread() }.get()

  override fun <T> interceptContinuation(continuation: Continuation<T>): Continuation<T> = object : Continuation<T> {
    override val context = continuation.context

    override fun resumeWith(result: Result<T>) {
      executor.execute { continuation.resumeWith(result) }
    }
  }

  /** Starts [block] on the worker, as `Promise.async` does, and returns its outcome. */
  fun <T> launch(block: suspend () -> T): Pending<T> {
    val outcome = Pending<T>()
    block.startCoroutine(Continuation(this) { outcome.result = it })
    return outcome
  }

  /** Waits until [outcome] has a result, draining [main] meanwhile (the test thread is the main thread). */
  fun <T> await(outcome: Pending<T>, main: FakeMainThread): Pending<T> {
    val deadline = System.currentTimeMillis() + 5000
    while (outcome.result == null && System.currentTimeMillis() < deadline) {
      main.drain()
      Thread.sleep(5)
    }
    return outcome
  }
}
