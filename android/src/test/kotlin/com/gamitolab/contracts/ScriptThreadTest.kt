@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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
}
