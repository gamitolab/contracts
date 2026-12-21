package com.gamitolab.contracts

import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Stands in, on the JVM, for the Android binding (`nitro/kotlin/.../BaseBinding.kt`), which `ContractRuntime` finds by
 * name at the first entry. Same shape: an inert object with three static functions, `isMainThread`, `post` and `bind`.
 * Its `bind` mirrors the real one, including the base's own check that it runs on the main thread; its `post` feeds the
 * same queue as the bound main-thread port, as the real one posts to the same Looper.
 */
internal object FakeBinding {
  /** The threads this fake treats as the main thread: the test thread, or several to race the first entry. */
  @Volatile var mains: Set<Thread> = emptySet()
  @Volatile var ports: RuntimePorts? = null
  @Volatile var failure: Throwable? = null
  /** A pause inside `bind`, between its "already bound?" check and its work, that lets unguarded binds overlap. */
  @Volatile var bindPauseMs = 0L
  val binds = AtomicInteger()
  val questions = AtomicInteger()

  @JvmStatic fun isMainThread(): Boolean {
    questions.incrementAndGet()
    return Thread.currentThread() in mains
  }

  @JvmStatic fun post(block: Runnable) {
    ports!!.mainThread.post { block.run() }
  }

  @JvmStatic fun bind() {
    if (ContractRuntime.current() != null) return
    // The base's `BrownfieldRuntime.addListener` throws IllegalStateException off the main thread.
    check(Thread.currentThread() in mains) { "Use BrownfieldRuntime and surface hosts on the main thread." }
    if (bindPauseMs > 0) Thread.sleep(bindPauseMs)
    binds.incrementAndGet()
    failure?.let { failure = null; throw it }
    ContractRuntime.bind(ports!!)
  }
}

/** The first entry into the library binds the runtime: on the main thread only, once, never waiting for it. */
class FirstEntryTest {
  private val main = FakeMainThread()
  private val activity = FakeSurfaceActivity()
  private val lifecycle = FakeLifecycle()

  @Before fun setUp() {
    ContractRuntime.unbindForTests()
    ContractRuntime.binder = FakeBinding::class.java.name
    FakeBinding.mains = setOf(Thread.currentThread())
    FakeBinding.bindPauseMs = 0
    FakeBinding.ports = RuntimePorts(main, activity, lifecycle)
    FakeBinding.failure = null
    FakeBinding.binds.set(0)
    FakeBinding.questions.set(0)
  }

  @After fun tearDown() = ContractRuntime.unbindForTests()

  /** Runs [block] on another thread; fails (instead of hanging) when it does not finish within 5 s. */
  private fun onOtherThread(block: () -> Unit): Throwable? {
    var failure: Throwable? = null
    val worker = thread { try { block() } catch (error: Throwable) { failure = error } }
    worker.join(5000)
    assertFalse("the other thread is still running: it waits for the main thread", worker.isAlive)
    return failure
  }

  @Test fun firstEntry_onMain_bindsOnce() {
    assertNull(ContractRuntime.current())
    Contracts.provide(Orders, HostOrders())
    assertNotNull(ContractRuntime.current())
    Contracts.provide(Orders, HostOrders())
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(1, FakeBinding.binds.get())
  }

  @Test fun firstEntry_fromJavaScript_onMain_binds() {
    ContractCore.checkConsume(Orders, Orders.hash)
    assertEquals(1, FakeBinding.binds.get())
    assertNotNull(ContractRuntime.current())
  }

  /**
   * A host that provides in `Application.onCreate`, before it configures the runtime: the provide is the first entry
   * and binds; once the runtime is configured (created, then ready), JavaScript consumes the host's provider.
   */
  @Test fun provideBeforeConfigure_bindsAtFirstEntry_andJavaScriptReachesTheHost() {
    lifecycle.generation = 0 // no JavaScript runtime yet
    val host = HostOrders()
    Contracts.provide(Orders, host)
    assertEquals(1, FakeBinding.binds.get())

    lifecycle.created()
    lifecycle.ready()
    ContractCore.checkConsume(Orders, Orders.hash)
    assertTrue(Contracts.consume(Orders).showOrder("A-1"))
    assertEquals(1, host.calls)
    assertEquals(1, FakeBinding.binds.get())
  }

  /**
   * Off the main thread the first entry binds nothing, never calls the base and fails with `WrongThread`, like every
   * other main-thread call; the binder class is not poisoned, so the next main-thread entry binds.
   */
  @Test fun firstEntry_offMain_throwsWrongThread_leavesUnbound_thenMainBinds() {
    for (entry in listOf<() -> Unit>({ Contracts.provide(Orders, HostOrders()) }, { Contracts.consume(Orders).showOrder("A-1") })) {
      val error = onOtherThread(entry)
      assertTrue("expected ContractException, got $error", error is ContractException)
      assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
      assertEquals("Orders", error.contract)
    }
    assertNull(ContractRuntime.current())
    assertEquals(0, FakeBinding.binds.get())

    Contracts.provide(Orders, HostOrders())
    assertEquals(1, FakeBinding.binds.get())
    assertNotNull(ContractRuntime.current())
  }

  /** The main thread is busy (blocked here) while another thread makes the first entry: that thread does not wait. */
  @Test fun firstEntry_offMain_whileMainIsBusy_doesNotWait() {
    val started = CountDownLatch(1)
    var error: Throwable? = null
    val worker = thread {
      started.countDown()
      try { Contracts.provide(Orders, HostOrders()) } catch (failure: Throwable) { error = failure }
    }
    assertTrue(started.await(5, TimeUnit.SECONDS))
    worker.join(5000) // the main thread blocks here and serves nothing
    assertFalse(worker.isAlive)
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
  }

  /** Many threads at once, the main thread among them: one runtime, one bind, every other thread `WrongThread`. */
  @Test fun firstEntry_concurrent_offMainThreadsFailWrongThread() {
    val go = CountDownLatch(1)
    val failures = java.util.Collections.synchronizedList(ArrayList<Throwable>())
    val workers = (1..8).map { thread { go.await(); try { Contracts.provide(Orders, HostOrders()) } catch (error: Throwable) { failures += error } } }
    go.countDown()
    Contracts.provide(Orders, HostOrders())
    workers.forEach { it.join(5000) }
    assertTrue(workers.none { it.isAlive })
    assertEquals(1, FakeBinding.binds.get())
    assertEquals(8, failures.size)
    assertTrue(failures.all { it is ContractException && it.reason == ContractFailureReason.WrongThread })
  }

  /**
   * Several threads the binding takes for the main thread make the first entry at once, and the binding pauses inside
   * `bind`: the runtime still calls it once (its lock and its second "bound?" check), so the base gets one listener.
   */
  @Test fun firstEntry_concurrent_bindsOnce() {
    val go = CountDownLatch(1)
    val runtimes = java.util.Collections.synchronizedList(ArrayList<ContractRuntime>())
    val failures = java.util.Collections.synchronizedList(ArrayList<Throwable>())
    val workers = (1..8).map {
      thread(start = false) { go.await(); try { runtimes += ContractRuntime.require("Orders", null) } catch (error: Throwable) { failures += error } }
    }
    FakeBinding.mains = workers.toSet()
    FakeBinding.bindPauseMs = 50
    workers.forEach { it.start() }
    go.countDown()
    workers.forEach { it.join(5000) }
    assertTrue(workers.none { it.isAlive })
    assertEquals(emptyList<Throwable>(), failures)
    assertEquals(1, FakeBinding.binds.get())
    assertEquals(8, runtimes.size)
    runtimes.forEach { assertSame(ContractRuntime.current(), it) }
  }

  /**
   * A Promise member called off the main thread as the first entry: posted to the main thread, never waited for; there
   * it binds and runs as a bound call would. A host that only consumes calls it from a worker before anything else.
   */
  @Test fun firstEntry_promise_offMain_isPostedToMain_bindsThere_andAnswers() {
    val worker = WorkerInterceptor()
    val call = worker.launch { Contracts.consume(Loyalty).redeem("C-1") }
    Thread.sleep(50)
    assertNull("the call answered before the main thread ran it: ${call.result}", call.result)
    assertEquals(0, FakeBinding.binds.get())

    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host) // the next main-thread entry; the posted call follows it on the main thread
    worker.await(call, main)
    assertEquals(Unit, call.value)
    assertEquals(listOf("C-1"), host.redeemed)
    assertSame(Thread.currentThread(), host.redeemThread)
    assertEquals(1, FakeBinding.binds.get())
  }

  /** The same with nobody providing: the posted call binds on the main thread and fails as a bound call would. */
  @Test fun firstEntry_promise_offMain_bindsOnMain_thenFailsNoProvider() {
    val worker = WorkerInterceptor()
    val call = worker.launch { Contracts.consume(Loyalty).redeem("C-1") }
    worker.await(call, main)
    assertEquals(ContractFailureReason.NoProvider, (call.failure as ContractException).reason)
    assertEquals(1, FakeBinding.binds.get())
  }

  /** A member that returns nothing, off the main thread as the first entry: returns at once, runs on the main thread. */
  @Test fun firstEntry_void_offMain_returnsAtOnce_andRunsOnMain() {
    val log = ArrayList<String>()
    assertNull(onOtherThread { Contracts.consume(Shop).trackEvent(AnalyticsEvent("opened", 1.0)) })
    assertEquals(0, FakeBinding.binds.get())
    ContractCore.provideFromJS(Shop, Shop.hash, shopFunctions(log), null, true)
    main.drain()
    assertEquals(listOf("track"), log)
    assertEquals(1, FakeBinding.binds.get())
  }

  /** A listener added off the main thread as the first entry: registered on the main thread, where it binds. */
  @Test fun firstEntry_addListener_offMain_registersOnMain() {
    val seen = java.util.Collections.synchronizedList(ArrayList<Double>())
    assertNull(onOtherThread { Contracts.consume(Loyalty).points.addListener { seen += it } })
    val removed = java.util.concurrent.atomic.AtomicReference<ValueSubscription>()
    assertNull(onOtherThread { removed.set(Contracts.consume(Loyalty).points.addListener { seen += -it }) })
    assertNull(onOtherThread { removed.get().remove() }) // removed off the main thread: never notified
    assertEquals(0, FakeBinding.binds.get())
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    main.drain()
    host.points.set(2.0)
    assertEquals(listOf(2.0), seen.toList())
    assertEquals(1, FakeBinding.binds.get())
  }

  /** `ProvidedValue.set` is main thread only, bound or not: off it, `WrongThread`, and nothing binds or changes. */
  @Test fun providedValueSet_offMain_unbound_throwsWrongThread() {
    val value = ProvidedValue(1.0)
    val error = onOtherThread { value.set(2.0) }
    assertTrue("expected ContractException, got $error", error is ContractException)
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
    assertEquals(1.0, value.value, 0.0)
    value.set(3.0) // on the main thread, unbound: fine, and binds nothing
    assertEquals(3.0, value.value, 0.0)
    assertEquals(0, FakeBinding.binds.get())
    assertNull(ContractRuntime.current())
  }

  private fun shopFunctions(log: MutableList<String>): ShopFunctions = ShopFunctions(
    translate = { key -> log += "translate"; "t:$key" },
    getAccessToken = { log += "token"; "token" },
    openCheckout = { order -> log += "checkout"; Outcome(OutcomeStatus.PAID, order.id) },
    trackEvent = { log += "track" },
    session = FakeJsValue(Session("u", true)).source(Shop, "session"),
  )

  /** `bind` is atomic: concurrent binds (the binding and a test, say) make one runtime. */
  @Test fun bind_concurrent_makesOneRuntime() {
    ContractRuntime.binder = "com.gamitolab.contracts.NoSuchBinding"
    val go = CountDownLatch(1)
    val runtimes = java.util.Collections.synchronizedList(ArrayList<ContractRuntime>())
    val workers = (1..8).map { thread { go.await(); runtimes += ContractRuntime.bind(RuntimePorts(main, activity, lifecycle)) } }
    go.countDown()
    workers.forEach { it.join(5000) }
    assertEquals(8, runtimes.size)
    runtimes.forEach { assertSame(ContractRuntime.current(), it) }
  }

  /** A failure of the binding reaches the caller as it was thrown, and the next entry tries again. */
  @Test fun binderFailure_reachesTheCaller_unwrapped_andTheNextEntryBinds() {
    FakeBinding.failure = IllegalStateException("the base refused")
    val error = runCatching { Contracts.provide(Orders, HostOrders()) }.exceptionOrNull()
    assertTrue("expected IllegalStateException, got $error", error is IllegalStateException)
    assertEquals("the base refused", error!!.message)
    assertNull(ContractRuntime.current())
    Contracts.provide(Orders, HostOrders())
    assertNotNull(ContractRuntime.current())
  }

  /** Without the binding class (a build that lost it) nothing binds: `RuntimeGone`, "not bound", and it says why. */
  @Test fun missingBinder_failsRuntimeGone_namingTheBinder() {
    ContractRuntime.binder = "com.gamitolab.contracts.NoSuchBinding"
    val error = expectFailure { Contracts.provide(Orders, HostOrders()) }
    assertEquals(ContractFailureReason.RuntimeGone, error.reason)
    assertTrue(error.message!!, error.message!!.contains("not bound to the app yet"))
    assertTrue(error.message!!, error.message!!.contains("com.gamitolab.contracts.NoSuchBinding"))
    assertNull(ContractRuntime.current())
  }

  /** `unbindForTests` points the lookup back at the Android binding's name. */
  @Test fun unbindForTests_restoresTheBindingName() {
    ContractRuntime.unbindForTests()
    assertEquals("com.gamitolab.contracts.BaseBinding", ContractRuntime.binder)
    assertEquals(ContractRuntime.BINDER, ContractRuntime.binder)
  }

  // The Android side, which the JVM does not compile: checked over its sources.

  private val binding = File("nitro/kotlin/com/gamitolab/contracts/BaseBinding.kt")

  /**
   * The class the runtime looks up is the Android binding, an inert object (its class initializer binds nothing, so
   * loading it off the main thread cannot poison it) whose three static functions the keep rules keep by name.
   */
  @Test fun androidBinding_isTheInertObjectTheKeepRulesKeep() {
    val text = binding.readText()
    assertTrue(text.contains("internal object BaseBinding {"))
    assertTrue(text.contains("@JvmStatic fun isMainThread(): Boolean"))
    assertTrue(text.contains("@JvmStatic fun bind()"))
    assertTrue(text.contains("@JvmStatic fun post(block: Runnable)"))
    assertFalse("no initializer may bind", Regex("""\binit\s*\{""").containsMatchIn(text))
    assertFalse("the Looper check only, never the base", text.substringAfter("fun isMainThread").substringBefore("\n").contains("BrownfieldRuntime"))
    val rules = File("library/consumer-rules.pro").readLines().filter { it.startsWith("-keep") }
    assertTrue(rules.toString(), rules.contains("-keep class com.gamitolab.contracts.BaseBinding { public static boolean isMainThread(); public static void post(java.lang.Runnable); public static void bind(); }"))
    assertTrue(rules.toString(), rules.contains("-keep class com.margelo.nitro.contracts.** { *; }"))
    assertTrue(File("library/build.gradle.kts").readText().contains("consumerProguardFiles(\"consumer-rules.pro\")"))
  }

  /** One binding mechanism: no load-time provider in the manifest (a merged AAR would drop it anyway). */
  @Test fun manifest_declaresNoProvider() {
    val manifest = File("library/src/main/AndroidManifest.xml").readText()
    assertFalse(manifest.contains("<provider"))
    assertFalse(binding.readText().contains("ContentProvider"))
  }
}
