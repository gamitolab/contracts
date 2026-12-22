@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * JavaScript on its own thread (React Native): a real second thread stands in for it, and `wake` posts to that thread's
 * queue as Nitro's callbacks do. The Swift suite of the same name covers the same behaviour.
 */
class ScriptThreadTest {
  /** The thread JavaScript would run on, with its own queue. */
  private inner class FakeScript {
    private val queue = LinkedBlockingQueue<() -> Unit>()
    private val thread = Thread({ while (true) queue.take()() }, "fake.js").apply { isDaemon = true; start() }

    fun async(body: () -> Unit) = queue.put(body)

    /** Runs [body] on the script thread and returns its result; main keeps running what is posted to it meanwhile. */
    fun <R> run(body: () -> R): R {
      var result: Result<R>? = null
      val done = CountDownLatch(1)
      async { result = runCatching(body); done.countDown() }
      while (!done.await(1, TimeUnit.MILLISECONDS)) h.main.drain()
      h.main.drain()
      return result!!.getOrThrow()
    }

    /** Keeps the script thread busy until the returned latch is released. */
    fun block(): CountDownLatch {
      val gate = CountDownLatch(1)
      val entered = CountDownLatch(1)
      async { entered.countDown(); gate.await() }
      entered.await()
      return gate
    }

    fun connect() = ContractCore.connect({ async { ContractCore.drain() } })

    val isCurrent get() = Thread.currentThread() === thread
  }

  private lateinit var h: Harness
  private lateinit var js: FakeScript
  private val log = java.util.Collections.synchronizedList(ArrayList<String>())

  @Before fun start() {
    h = Harness()
    js = FakeScript()
    js.run { js.connect() }
  }

  @After fun stop() {
    JSRuntime.disconnectForTests()
    JSRuntime.hostPatience = JSRuntime.DEFAULT_HOST_PATIENCE
    JSRuntime.scriptPatience = JSRuntime.DEFAULT_SCRIPT_PATIENCE
  }

  private fun provideHost() = Contracts.provide(Orders, object : OrdersProvider {
    override fun showOrder(id: String): Boolean {
      assertTrue(h.main.isMainThread())
      log += "host:$id"
      return true
    }
  })

  /** A React provider as the generated adapter wraps it on the script thread. */
  private fun provideReact(scope: String? = null, onShow: (String) -> Boolean = { false }): Provision = js.run {
    val line = ContractCore.scriptThread()
    val functions = ordersFunctions { id ->
      ContractCore.callJS(line, Orders, "showOrder") {
        assertTrue("a React provider ran off the script thread", js.isCurrent)
        log += "react:$id"
        onShow(id)
      }
    }
    ContractCore.provideFromJS(Orders, Orders.hash, functions, scope, true)
  }

  private fun fromJS(id: String, consumer: OrdersConsumer = Contracts.consume(Orders)) =
    ContractCore.fromJS(Orders, "showOrder") { consumer.showOrder(id) }

  private fun reason(body: () -> Unit) = expectFailure(body).reason

  @Test fun sync_fromScript_runsTheHostOnMain_andReturnsItsAnswer() {
    provideHost()
    assertTrue(js.run { fromJS("A") })
    assertEquals(listOf("host:A"), log)
  }

  @Test fun sync_fromScript_failsWithTheTypedError() {
    assertEquals(ContractFailureReason.NoProvider, reason { js.run { fromJS("A") } })
  }

  @Test fun void_fromScript_returnsAtOnce_andKeepsOrderWithLaterSyncCalls() {
    provideHost()
    val returned = CountDownLatch(1)
    js.async { ContractCore.sendFromJS(Orders, "showOrder") { log += "void" }; returned.countDown() }
    assertTrue("the call waited for main", returned.await(5, TimeUnit.SECONDS))
    assertEquals(emptyList<String>(), log)
    js.run { fromJS("A") }
    assertEquals(listOf("void", "host:A"), log)
  }

  @Test fun entry_fromAThreadThatIsNotJavaScripts_throwsWrongThread() {
    assertEquals(ContractFailureReason.WrongThread, (offMain { fromJS("A") } as ContractException).reason)
  }

  @Test fun sync_fromHost_runsTheReactProviderOnTheScriptThread() {
    provideReact { true }
    assertTrue(Contracts.consume(Orders).showOrder("A"))
    assertEquals(listOf("react:A"), log)
  }

  @Test fun void_fromHost_returnsAtOnce_andKeepsOrderWithLaterSyncCalls() {
    provideReact { true }
    val line = JSRuntime.current
    val gate = js.block()
    ContractCore.sendToJS(line, Orders, "showOrder") { log += "void" }
    assertEquals(emptyList<String>(), log)
    gate.countDown()
    Contracts.consume(Orders).showOrder("A")
    assertEquals(listOf("void", "react:A"), log)
  }

  @Test fun reactFailure_reachesTheHostTyped() {
    provideReact { error("boom") }
    assertEquals(ContractFailureReason.ProviderFailed("boom"), reason { Contracts.consume(Orders).showOrder("A") })
  }

  @Test fun nested_hostToReactToHost_answers() {
    provideHost()
    h.activity.set("s", isActive = false)
    provideReact("s") { id -> fromJS("inner-$id") }
    assertTrue(Contracts.consume(Orders, surface = "s").showOrder("A"))
    assertEquals(listOf("react:A", "host:inner-A"), log)
  }

  @Test fun nested_reactToHostToReact_answers() {
    provideReact("s") { true }
    assertTrue(js.run { fromJS("A", Contracts.consume(Orders, surface = "s")) })
  }

  @Test fun callsStartedAtTheSameTimeFromBothSides_bothAnswer() {
    provideHost()
    h.activity.set("s", isActive = false)
    provideReact("s") { false }
    val named = Contracts.consume(Orders, surface = "s")
    repeat(200) {
      val done = CountDownLatch(1)
      var answer: Boolean? = null
      js.async { answer = runCatching { fromJS("A") }.getOrNull(); done.countDown() }
      assertFalse(named.showOrder("B"))
      while (!done.await(1, TimeUnit.MILLISECONDS)) h.main.drain()
      assertEquals(true, answer)
    }
  }

  @Test fun hostSync_timesOut_andNeverRunsLater() {
    provideReact { true }
    JSRuntime.hostPatience = 50
    val gate = js.block()
    assertEquals(ContractFailureReason.TimedOut, reason { Contracts.consume(Orders).showOrder("A") })
    gate.countDown()
    js.run { }
    assertEquals("a call that timed out before it started must not run", emptyList<String>(), log)
  }

  @Test fun scriptSync_timesOut_whenMainNeverTakesIt() {
    provideHost()
    JSRuntime.scriptPatience = 50
    var failure: Throwable? = null
    val failed = CountDownLatch(1)
    js.async { failure = runCatching { fromJS("A") }.exceptionOrNull(); failed.countDown() }
    assertTrue(failed.await(5, TimeUnit.SECONDS)) // main serves nothing here
    assertEquals(ContractFailureReason.TimedOut, (failure as ContractException).reason)
    h.main.drain()
    assertEquals(emptyList<String>(), log)
  }

  @Test fun end_failsTheHostCallThatIsWaiting() {
    provideReact { true }
    val gate = js.block()
    val runtime = JSRuntime.current!!
    Thread { Thread.sleep(50); runtime.end() }.start()
    assertEquals(ContractFailureReason.RuntimeGone, reason { Contracts.consume(Orders).showOrder("A") })
    gate.countDown()
  }

  @Test fun reconnect_endsTheRuntimeBefore_andStaleHandlesDoNothing() {
    val provision = provideReact { true }
    val old = JSRuntime.current!!
    js.run { js.connect() }
    assertTrue(old.isClosed)
    assertNotEquals(old.generation, JSRuntime.current!!.generation)
    assertEquals(ContractFailureReason.NoProvider, reason { Contracts.consume(Orders).showOrder("A") })
    js.run { ContractCore.withdraw(provision) }
    provideReact { true }
    assertTrue(Contracts.consume(Orders).showOrder("B"))
  }

  @Test fun provide_mismatch_throwsAtOnce_andLaterConsumersSeeIt() {
    val expected = ContractFailureReason.ContractMismatch("other", Orders.hash)
    assertEquals(expected, reason { js.run { ContractCore.provideFromJS(Orders, "other", ordersFunctions { true }, null, true) } })
    assertEquals(expected, reason { Contracts.consume(Orders).showOrder("A") })
  }

  @Test fun provision_fromScript_enablesAndWithdraws_inOrder() {
    val provision = provideReact { true }
    js.run { ContractCore.setEnabled(provision, false) }
    assertEquals(ContractFailureReason.NoProvider, reason { Contracts.consume(Orders).showOrder("A") })
    js.run { ContractCore.setEnabled(provision, true) }
    assertTrue(Contracts.consume(Orders).showOrder("A"))
    js.run { ContractCore.withdraw(provision) }
    assertEquals(ContractFailureReason.NoProvider, reason { Contracts.consume(Orders).showOrder("A") })
  }

  @Test fun hostValue_firstReadWaitsForMain_laterReadsDoNot() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val points = Contracts.consume(Loyalty).points
    assertEquals(1.0, js.run { ContractCore.readFromJS(points) }, 0.0)
    host.points.set(2.0)
    var read: Double? = null
    val done = CountDownLatch(1)
    js.async { read = ContractCore.readFromJS(points); done.countDown() }
    assertTrue("the read waited for main", done.await(5, TimeUnit.SECONDS))
    assertEquals(2.0, read!!, 0.0)
  }

  @Test fun hostValue_mirrorFollowsTheProvider_evenToAnEqualValue() {
    val first = Contracts.provide(Loyalty, HostLoyalty(1.0))
    val points = Contracts.consume(Loyalty).points
    assertEquals(1.0, js.run { ContractCore.readFromJS(points) }, 0.0)
    first.withdraw()
    assertEquals(ContractFailureReason.NoProvider, reason { js.run { ContractCore.readFromJS(points) } })
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    assertEquals(1.0, js.run { ContractCore.readFromJS(points) }, 0.0)
  }

  @Test fun hostValue_listener_hearsEveryChangeAfterItRegistered() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val points = Contracts.consume(Loyalty).points
    val heard = ArrayList<Double>()
    val listener = js.run { ContractCore.listenFromJS(points) { heard += it } }
    host.points.set(2.0)
    host.points.set(2.0)
    host.points.set(3.0)
    assertEquals(listOf(2.0, 3.0), heard)
    js.run { listener.remove() }
    host.points.set(4.0)
    assertEquals(listOf(2.0, 3.0), heard)
  }

  @Test fun reactValue_isStartedByScript_soTheHostNeverWaits_andFollowsIt() {
    var value = 7.0
    var tell: ((Double) -> Unit)? = null
    js.run {
      val points = ContractCore.jsValue(ContractCore.scriptThread(), Loyalty, "points", { value }, { onChange -> tell = onChange; { } })
      ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(points), null, true)
    }
    val gate = js.block()
    val points = Contracts.consume(Loyalty).points
    assertEquals(7.0, points.current, 0.0)
    gate.countDown()
    val heard = ArrayList<Double>()
    points.addListener { heard += it }
    js.run { value = 8.0; tell!!(8.0) }
    assertEquals(8.0, heard.last(), 0.0)
    assertEquals(8.0, points.current, 0.0)
  }

  /** Only JavaScript's thread may read a buffer of JavaScript, so React is called and its answer converted there. */
  @Test fun awaitJS_callsReact_andConvertsItsAnswer_onTheScriptThread() {
    val line = js.run { ContractCore.scriptThread() }
    val places = ArrayList<Boolean>()
    val outcome = launch {
      ContractCore.awaitJS<Int>(line, Orders, "showOrder") { answer ->
        places += js.isCurrent
        js.async { answer.resolve { places += js.isCurrent; 5 } }
      }
    }
    js.run { }
    js.run { }
    assertEquals(5, outcome.value)
    assertEquals(listOf(true, true), places)
  }

  @Test fun awaitJS_cancelledBeforeJavaScriptTakesTheCall_neverReachesReact() {
    var asked = 0
    js.run {
      val line = ContractCore.scriptThread()
      val functions = loyaltyFunctions(FakeJsValue(1.0).source(Loyalty, "points")) { ContractCore.awaitJS<Unit>(line, Loyalty, "redeem") { asked += 1; it.resolve { } } }
      ContractCore.provideFromJS(Loyalty, Loyalty.hash, functions, null, true)
    }
    val gate = js.block()
    val call = CoroutineScope(Dispatchers.Default).async { withTimeoutOrNull(50) { Contracts.consume(Loyalty).redeem("R") } }
    while (!call.isCompleted) h.main.drain()
    gate.countDown()
    js.run { }
    assertEquals(0, asked)
  }

  /** A listener of the app that throws while main waits for React: the call keeps its answer, and main gets the failure. */
  @Test fun aHostListenerThatThrows_isNotTheAnswerOfTheCallMainWaitsFor() {
    h.activity.set("s", isActive = false)
    var tell: ((Double) -> Unit)? = null
    js.run {
      val points = ContractCore.jsValue(ContractCore.scriptThread(), Loyalty, "points", { 1.0 }, { onChange -> tell = onChange; { } })
      ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(points), null, true)
    }
    Contracts.consume(Loyalty).points.addListener { throw IllegalStateException("a bug of the app") }
    provideReact("s") { tell!!(2.0); true }
    assertTrue(Contracts.consume(Orders, surface = "s").showOrder("A"))
    assertEquals("a bug of the app", runCatching { h.main.drain() }.exceptionOrNull()?.message)
  }

  @Test fun hostSync_timesOut_whileTheScriptThreadKeepsCallingMain() {
    h.activity.set("s", isActive = false)
    provideReact("s") { true }
    JSRuntime.hostPatience = 100
    val isOver = AtomicBoolean()
    js.async { repeat(100) { if (!isOver.get()) { ContractCore.sendFromJS(Orders, "showOrder") { }; Thread.sleep(20) } } }
    val start = System.nanoTime()
    assertEquals(ContractFailureReason.TimedOut, reason { Contracts.consume(Orders, surface = "s").showOrder("A") })
    assertTrue(System.nanoTime() - start < TimeUnit.MILLISECONDS.toNanos(500))
    isOver.set(true)
    js.run { }
  }

  /** The same without a pause: main always has something to serve, and stops at its limit all the same. */
  @Test fun hostSync_timesOut_whileTheScriptThreadFloodsMain() {
    h.activity.set("s", isActive = false)
    provideReact("s") { true }
    JSRuntime.hostPatience = 100
    val isOver = AtomicBoolean()
    js.async {
      val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
      while (!isOver.get() && System.nanoTime() < end) ContractCore.sendFromJS(Orders, "showOrder") { Thread.sleep(0, 20_000) }
    }
    val start = System.nanoTime()
    assertEquals(ContractFailureReason.TimedOut, reason { Contracts.consume(Orders, surface = "s").showOrder("A") })
    assertTrue(System.nanoTime() - start < TimeUnit.MILLISECONDS.toNanos(600))
    isOver.set(true)
    js.run { }
  }

  /** The time main spends in the host's own code is not time it waits for React. */
  @Test fun hostSync_answers_whenTheHostCodeReactCallsTakesLongerThanTheLimit() {
    h.activity.set("s", isActive = false)
    JSRuntime.hostPatience = 100
    provideReact("s") { ContractCore.fromJS(Orders, "showOrder") { Thread.sleep(300); true } }
    assertTrue(Contracts.consume(Orders, surface = "s").showOrder("A"))
  }

  /** What React sent before it answered has arrived when the host has the answer, as when JavaScript runs on main. */
  @Test fun hostSync_returnsAfterWhatReactSentBeforeItsAnswer() {
    h.activity.set("s", isActive = false)
    provideReact("s") { ContractCore.sendFromJS(Orders, "showOrder") { log += "void" }; true }
    repeat(50) { round ->
      Contracts.consume(Orders, surface = "s").showOrder("A")
      assertEquals("a call without an answer came after the answer that followed it", round + 1, log.count { it == "void" })
    }
  }

  /**
   * React sends a call whose host code outlasts the limit, and then asks the app something: it waits for main all that
   * time, so the limit does not run.
   */
  @Test fun hostSync_answers_whenReactOnlyWaitedForMain() {
    h.activity.set("s", isActive = false)
    JSRuntime.hostPatience = 100
    provideReact("s") {
      ContractCore.sendFromJS(Orders, "showOrder") { Thread.sleep(300) }
      ContractCore.fromJS(Orders, "showOrder") { true }
    }
    assertTrue(Contracts.consume(Orders, surface = "s").showOrder("A"))
  }

  // A runtime that ended.

  @Test fun afterItsRuntimeEnded_aSyncCallFailsWithRuntimeGone_andACallWithoutAnAnswerStillReachesTheHost() {
    provideHost()
    ContractIntegration.runtimeWillEnd()
    assertEquals(ContractFailureReason.RuntimeGone, reason { js.run { fromJS("A") } })
    js.run { ContractCore.sendFromJS(Orders, "showOrder") { log += "void" } }
    assertEquals(listOf("void"), log)
  }

  @Test fun afterItsRuntimeEnded_aListenerIsQuiet() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val points = Contracts.consume(Loyalty).points
    val heard = ArrayList<Double>()
    ContractIntegration.runtimeWillEnd()
    val listener = js.run { ContractCore.listenFromJS(points) { heard += it } }
    host.points.set(2.0)
    js.run { listener.remove() }
    assertEquals(emptyList<Double>(), heard)
  }

  /** React of the old runtime mounts one more screen after the next runtime said hello. */
  @Test fun aProviderOfARuntimeThatEnded_comesTooLate() {
    val next = FakeScript()
    next.run {
      next.connect()
      val line = ContractCore.scriptThread()
      ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { ContractCore.callJS(line, Orders, "showOrder") { true } }, null, true)
    }
    provideReact { false }
    assertTrue("the old runtime answered", Contracts.consume(Orders).showOrder("A"))
    assertEquals(1, h.runtime.linesOf("Orders").size)
  }

  /**
   * Between `runtimeWillEnd()` and the next hello the old JavaScript can still mount a screen: the app's own provider goes
   * on answering.
   */
  @Test fun aProviderAfterItsRuntimeEnded_comesTooLate_beforeTheNextOneSaysHello() {
    provideHost()
    ContractIntegration.runtimeWillEnd()
    provideReact { false }
    assertEquals(1, h.runtime.linesOf("Orders").size)
    assertTrue(Contracts.consume(Orders).showOrder("A"))
  }

  /** React removes its providers when an old runtime closes its screens. */
  @Test fun theHandleOfARuntimeThatWentAway_doesNothing() {
    val provision = provideReact { true }
    ContractIntegration.runtimeWillEnd()
    js.run { ContractCore.setEnabled(provision, false); ContractCore.withdraw(provision) }
  }

  // A synchronous event of React Native: it runs JavaScript on main while the script thread waits.

  private fun <R> inEvent(body: () -> R): R {
    val parked = js.block()
    val start = System.nanoTime()
    try { return body() } finally {
      parked.countDown()
      assertTrue("main waited for the thread that waits for it", System.nanoTime() - start < TimeUnit.SECONDS.toNanos(1))
    }
  }

  /**
   * The first use of a contract can be inside the event. The hello comes from main then, and JavaScript has a thread of
   * its own all the same: React Native has announced it.
   */
  @Test fun event_helloFromMain_leavesReactOnItsOwnThread() {
    provideHost()
    val late = FakeScript()
    val parked = late.block()
    JSRuntime.announceOwnThread()
    late.connect()
    val line = ContractCore.scriptThread()
    val functions = ordersFunctions { ContractCore.callJS(line, Orders, "showOrder") { late.isCurrent } }
    ContractCore.provideFromJS(Orders, Orders.hash, functions, "s", true)
    parked.countDown()
    assertTrue("React ran on main", Contracts.consume(Orders, surface = "s").showOrder("A"))
    h.activity.set("s", isActive = false)
    assertTrue(late.run { fromJS("B") })
    assertEquals(listOf("host:B"), log)
    // The announcement was for that hello only: the next runtime lives on main.
    h.lifecycle.start()
    assertNull(ContractCore.scriptThread())
  }

  @Test fun event_aCallRunsAtOnce_afterWhatTheScriptThreadSentBefore() {
    provideHost()
    val sent = CountDownLatch(1)
    js.async { ContractCore.sendFromJS(Orders, "showOrder") { log += "void" }; sent.countDown() }
    sent.await()
    assertTrue(inEvent { fromJS("A") })
    assertEquals(listOf("void", "host:A"), log)
  }

  @Test fun event_aHostThatCallsReactBack_isAnsweredOnMain() {
    var ranOnMain: Boolean? = null
    js.run {
      val line = ContractCore.scriptThread()
      val functions = ordersFunctions { ContractCore.callJS(line, Orders, "showOrder") { ranOnMain = h.main.isMainThread(); true } }
      ContractCore.provideFromJS(Orders, Orders.hash, functions, "s", true)
    }
    val named = Contracts.consume(Orders, surface = "s")
    named.showOrder("A")
    assertEquals(false, ranOnMain)
    inEvent { fromJS("A", named) }
    assertEquals(true, ranOnMain)
  }

  /** The script thread waits for the event, so React answers on main from the first call the event serves. */
  @Test fun event_aCallSentBefore_canAskReactBack() {
    h.activity.set("s", isActive = false)
    provideHost()
    js.run {
      val line = ContractCore.scriptThread()
      ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { ContractCore.callJS(line, Orders, "showOrder") { true } }, "s", true)
    }
    val answers = ArrayList<Boolean?>()
    val named = Contracts.consume(Orders, surface = "s")
    val sent = CountDownLatch(1)
    js.async { ContractCore.sendFromJS(Orders, "showOrder") { answers += runCatching { named.showOrder("B") }.getOrNull() }; sent.countDown() }
    sent.await()
    assertTrue(inEvent { fromJS("A") })
    assertEquals(listOf<Boolean?>(true), answers)
  }

  @Test fun event_aProviderWithAValue_doesNotWait_andAnswersLater() {
    inEvent {
      val points = ContractCore.jsValue(ContractCore.scriptThread(), Loyalty, "points", { 7.0 }, { { } })
      ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(points), null, true)
    }
    assertEquals(7.0, Contracts.consume(Loyalty).points.current, 0.0)
  }

  @Test fun event_aListenerIsRemovedLaterFromTheScriptThread() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val points = Contracts.consume(Loyalty).points
    val heard = ArrayList<Double>()
    val listener = inEvent { ContractCore.listenFromJS(points) { heard += it } }
    host.points.set(2.0)
    js.run { listener.remove() }
    host.points.set(3.0)
    assertEquals(listOf(2.0), heard)
  }

  @Test fun aProviderFromASynchronousEvent_stillRunsOnTheScriptThread() {
    val parked = js.block()
    val line = ContractCore.scriptThread()
    val functions = ordersFunctions { ContractCore.callJS(line, Orders, "showOrder") { js.isCurrent } }
    ContractCore.provideFromJS(Orders, Orders.hash, functions, null, true)
    parked.countDown()
    assertTrue("a React provider ran off the script thread", Contracts.consume(Orders).showOrder("A"))
  }
}
