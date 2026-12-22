@file:OptIn(InternalContractsApi::class, ExperimentalCoroutinesApi::class)

package com.gamitolab.contracts

import appcontracts.*

import java.util.concurrent.CountDownLatch
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Runtime lifecycle, threads, hash check points, Promise members. Names follow the Swift tests'. */
class LifecycleAndThreadsTest {
  private lateinit var h: Harness
  private val log = ArrayList<String>()

  @Before fun setUp() {
    h = Harness()
  }

  private fun shopFunctions(): ShopFunctions = ShopFunctions(
    translate = { key -> log += "translate"; "t:$key" },
    getAccessToken = { log += "token"; "token" },
    openCheckout = { order -> log += "checkout"; Outcome(OutcomeStatus.PAID, order.id) },
    trackEvent = { log += "track" },
    session = FakeJsValue(Session("u", true)).source(Shop, "session"),
  )

  private fun reactOrders(scope: String?, tag: String) =
    ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { log += tag; true }, scope, true)

  @Test fun test_willDestroy_dropsAllReactLines_keepsHostLines() {
    val host = HostOrders()
    Contracts.provide(Orders, host)
    reactOrders("S1", "s1")
    reactOrders(null, "module")
    expectFailure { ContractCore.provideFromJS(BackHandler, "0bad", backHandlerFunctions { true }, null, true) }
    assertEquals(3, h.runtime.linesOf("Orders").size)
    assertEquals(1, h.runtime.linesOf("BackHandler").size)

    h.lifecycle.end()

    assertEquals(1, h.runtime.linesOf("Orders").size)
    assertEquals(0, h.runtime.linesOf("BackHandler").size)
    h.activity.set("S1", isActive = true)
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(1, host.calls)
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_willDestroy_laterCalls_failRuntimeGone() {
    reactOrders(null, "module")
    reactOrders("S1", "s1")
    h.lifecycle.end()
    assertEquals(ContractFailureReason.RuntimeGone, expectFailure { Contracts.consume(Orders).showOrder("A-1") }.reason)
    val explicit = Contracts.consume(Orders, surface = "S1")
    assertEquals(ContractFailureReason.RuntimeGone, expectFailure { explicit.showOrder("A-1") }.reason)
    assertEquals(emptyList<String>(), log)
    h.lifecycle.start()
    assertEquals(ContractFailureReason.NoProvider, expectFailure { Contracts.consume(Orders).showOrder("A-1") }.reason)
  }

  /** Nitro UI does not say that its runtime ends, and while an app is developed the next one comes when its bundle does. */
  @Test fun a_runtime_on_main_that_ended_and_nobody_told_is_noticed_by_the_first_call_that_fails() {
    val destroyed = "Cannot call Callback<void ()> - the underlying `Dispatcher` has already been destroyed!"
    val dropped = "Timeouted! Promise<void> was destroyed in native."
    for (failure in listOf(destroyed, dropped)) {
      var isGone = false
      ContractCore.connect({}, ping = { if (isGone) error(destroyed) })
      ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { log += "asked"; throw ContractCore.providerFailed(Orders, "showOrder", RuntimeException(failure)) }, null, true)
      val ask = { Contracts.consume(Orders).showOrder("A-1") }
      assertTrue(expectFailure { ask() }.reason is ContractFailureReason.ProviderFailed) // it still lives
      isGone = true
      assertEquals(ContractFailureReason.RuntimeGone, expectFailure { ask() }.reason)
      assertEquals(ContractFailureReason.RuntimeGone, expectFailure { ask() }.reason)
      assertEquals(listOf("asked", "asked"), log) // and then it is not asked again
      val host = Contracts.provide(Orders, HostOrders())
      assertEquals(true, ask())
      host.withdraw()
      log.clear()
    }
  }

  /** The new bundle evaluates before "ready": its module-level provide must land and answer, as on iOS. */
  @Test fun module_provide_during_evaluation_after_restart_answers() {
    reactOrders(null, "old")
    h.lifecycle.end()
    h.lifecycle.start()
    reactOrders(null, "new")
    Contracts.consume(Orders).showOrder("A-1")
    Contracts.consume(Orders).showOrder("A-2")
    assertEquals(listOf("new", "new"), log)
  }

  @Test fun test_runtimeReady_hostRegistrationSurvives_newReactLineAnswers() {
    val host = HostOrders()
    Contracts.provide(Orders, host)
    reactOrders("S1", "old")
    h.activity.set("S1", isActive = true)
    h.lifecycle.restart()
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(1, host.calls)
    reactOrders("S1", "new")
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(listOf("new"), log)
    assertEquals(1, host.calls)
  }

  @Test fun test_willDestroy_stopsReactValuesWithoutCallingJS() {
    val js = FakeJsValue(1.0)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), null, true)
    val seen = ArrayList<Double>()
    Contracts.consume(Loyalty).points.addListener { seen += it }
    assertEquals(1, js.listeners.size)
    h.lifecycle.end()
    assertEquals(1, js.listeners.size) // its remove was not called
    js.change(2.0)
    assertEquals(emptyList<Double>(), seen)
    assertEquals(ContractFailureReason.RuntimeGone, expectFailure { Contracts.consume(Loyalty).points.current }.reason)
  }

  @Test fun test_promiseCall_routesToReactAndHost() {
    ContractCore.provideFromJS(Shop, Shop.hash, shopFunctions(), null, true)
    val token = launch { Contracts.consume(Shop).getAccessToken() }
    h.main.drain() // a React provider's result reaches the caller on a later main turn
    assertEquals("token", token.value)
    assertEquals(0, h.runtime.reactCallCount) // a settled call is no longer tracked
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    assertEquals(Unit, launch { Contracts.consume(Loyalty).redeem("R") }.value)
    assertEquals(listOf("R"), host.redeemed)
  }

  /**
   * A React provider settles its Promise inside a JavaScript call. The caller must resume on a later
   * main-thread turn, never inside that call: code after the `await` could reload React, and a runtime that ends
   * inside its own call aborts the process.
   */
  @Test fun react_promise_resumes_the_caller_on_a_later_main_turn() {
    ContractCore.provideFromJS(Shop, Shop.hash, shopFunctions(), null, true)
    val ok = launch { Contracts.consume(Shop).getAccessToken() }
    assertEquals(listOf("token"), log) // the provider ran at once, on the main thread
    assertNull("resumed inside the JavaScript call that settled the Promise", ok.result)
    h.main.drain()
    assertEquals("token", ok.value)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(FakeJsValue(120.0).source(Loyalty, "points")) { throw IllegalStateException("js broke $it") }, null, true)
    val failed = launch { Contracts.consume(Loyalty).redeem("R") }
    assertNull("rejection resumed inside the JavaScript call", failed.result)
    h.main.drain()
    assertEquals("js broke R", failed.failure?.message)
  }

  /**
   * A host call awaiting a React Promise member fails with `RuntimeGone` when the runtime goes away first,
   * instead of waiting forever; a late settlement from the old runtime is ignored.
   */
  @Test fun react_promise_in_flight_fails_runtime_gone_at_will_destroy() {
    var held: kotlin.coroutines.Continuation<Unit>? = null
    val functions = loyaltyFunctions(FakeJsValue(120.0).source(Loyalty, "points")) {
      kotlin.coroutines.suspendCoroutine<Unit> { held = it } // JavaScript never settles before the teardown
    }
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, functions, null, true)
    val call = launch { Contracts.consume(Loyalty).redeem("R") }
    h.main.drain()
    assertNull(call.result)
    h.lifecycle.end()
    h.main.drain()
    val error = call.failure as ContractException
    assertEquals(ContractFailureReason.RuntimeGone, error.reason)
    assertEquals("Loyalty", error.contract)
    assertEquals("redeem", error.member)
    held!!.resumeWith(Result.success(Unit)) // the old runtime settles late: nobody is resumed twice
    h.main.drain()
    assertEquals(ContractFailureReason.RuntimeGone, (call.failure as ContractException).reason)
  }

  @Test fun test_willDestroy_dropsJSListenersInRelays() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val native = ArrayList<Double>()
    val javaScript = ArrayList<Double>()
    Contracts.consume(Loyalty).points.addListener { native += it }
    Contracts.consume(Loyalty).points.addJavaScriptListener { javaScript += it }
    assertEquals(2, h.runtime.relayListenerCount(javaScript = null))
    h.lifecycle.end()
    assertEquals(0, h.runtime.relayListenerCount(javaScript = true))
    assertEquals(1, h.runtime.relayListenerCount(javaScript = false))
    host.points.set(2.0)
    assertEquals(listOf(2.0), native)
    assertEquals(emptyList<Double>(), javaScript)
  }

  @Test fun restart_drops_module_level_react_line() {
    reactOrders(null, "old")
    h.lifecycle.restart()
    assertEquals(ContractFailureReason.NoProvider, expectFailure { Contracts.consume(Orders).showOrder("A-1") }.reason)
    reactOrders(null, "new")
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(listOf("new"), log)
  }

  @Test fun test_syncReactCall_offMain_throwsWrongThread_beforeJS() {
    reactOrders(null, "module")
    val consumer = Contracts.consume(Orders)
    val error = offMain { consumer.showOrder("A-1") }
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
    h.main.drain()
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_voidCall_offMain_hopsToMain() {
    ContractCore.provideFromJS(Shop, Shop.hash, shopFunctions(), null, true)
    val threads = ArrayList<Thread>()
    val shop = Contracts.consume(Shop)
    assertNull(offMain { shop.trackEvent(AnalyticsEvent("e", 1.0)) })
    assertEquals(emptyList<String>(), log)
    h.main.drain()
    assertEquals(listOf("track"), log)
    // A failure after the hop has nobody to reach: dropped, no crash.
    Contracts.provide(Shop, object : ShopProvider {
      override fun translate(key: String) = key
      override suspend fun getAccessToken() = ""
      override suspend fun openCheckout(order: Order) = Outcome(OutcomeStatus.PAID, "")
      override fun trackEvent(event: AnalyticsEvent) { threads += Thread.currentThread(); throw IllegalStateException("host failed") }
      override val session = ProvidedValue(Session("u", true))
    })
    assertNull(offMain { shop.trackEvent(AnalyticsEvent("e", 1.0)) })
    h.main.drain()
    assertEquals(listOf(Thread.currentThread()), threads)
  }

  @Test fun provide_off_main_throws_wrong_thread() {
    val error = offMain { Contracts.provide(Orders, HostOrders()) }
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
    assertEquals(0, h.runtime.linesOf("Orders").size)
  }

  @Test fun promise_react_call_off_main_works() {
    ContractCore.provideFromJS(Shop, Shop.hash, shopFunctions(), null, true)
    val shop = Contracts.consume(Shop)
    var outcome: Pending<String>? = null
    assertNull(offMain { outcome = launch { shop.getAccessToken() } })
    assertNull(outcome!!.result)
    assertEquals(emptyList<String>(), log)
    h.main.drain()
    assertEquals("token", outcome!!.value)
    assertEquals(listOf("token"), log)
  }

  @Test fun host_promise_member_starts_on_main() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val loyalty = Contracts.consume(Loyalty)
    var outcome: Pending<Unit>? = null
    offMain { outcome = launch { loyalty.redeem("CODE") } }
    h.main.drain()
    assertEquals(Unit, outcome!!.value)
    assertSame(Thread.currentThread(), host.redeemThread)
    assertEquals(listOf("CODE"), host.redeemed)
  }

  /**
   * React calls a host Promise member through nitro-core's `Promise.async`, which runs on a worker dispatcher.
   * The host provider must still run on the main thread, as the doc comment and iOS say; the caller gets its result
   * back on its own dispatcher.
   */
  @Test fun host_promise_provider_runs_on_main_when_the_caller_has_a_worker_dispatcher() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val loyalty = Contracts.consume(Loyalty)
    val worker = WorkerInterceptor()
    var resumedOn: Thread? = null
    val outcome = worker.await(worker.launch { loyalty.redeem("CODE").also { resumedOn = Thread.currentThread() } }, h.main)
    assertEquals(Unit, outcome.value)
    assertSame("the host provider ran on ${host.redeemThread?.name}", Thread.currentThread(), host.redeemThread)
    assertSame(worker.worker, resumedOn)
  }

  @Test fun test_promiseCall_noProvider_throwsFromAsync() {
    val shop = Contracts.consume(Shop)
    val outcome = launch { shop.getAccessToken() }
    assertEquals(ContractFailureReason.NoProvider, (outcome.failure as ContractException).reason)
  }

  // Cancellation.

  /** Waits for [condition] while main runs what is posted to it. */
  private fun await(what: String, condition: () -> Boolean) {
    val deadline = System.currentTimeMillis() + 5000
    while (!condition() && System.currentTimeMillis() < deadline) { h.main.drain(); Thread.sleep(1) }
    assertTrue(what, condition())
  }

  private fun <T> finish(deferred: Deferred<T>): Deferred<T> = deferred.also { await("the caller still waits") { it.isCompleted } }

  /** A screen that goes away stops waiting for React, whatever React does later. */
  @Test fun a_timeout_ends_the_wait_for_react_and_the_late_answer_is_dropped() {
    var answer: Continuation<Unit>? = null
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(FakeJsValue(1.0).source(Loyalty, "points")) { suspendCoroutine { answer = it } }, null, true)
    val call = CoroutineScope(Dispatchers.Default).async { withTimeoutOrNull(100) { Contracts.consume(Loyalty).redeem("R") } }
    assertNull(finish(call).getCompleted())
    await("the call is still tracked") { h.runtime.reactCallCount == 0 }
    answer!!.resume(Unit)
    h.main.drain()
  }

  @Test fun a_call_cancelled_before_main_gets_to_it_reaches_nobody() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val started = CountDownLatch(1)
    val call = CoroutineScope(Dispatchers.Default).async { started.countDown(); Contracts.consume(Loyalty).redeem("R") }
    started.await()
    Thread.sleep(20) // the call is in main's queue now, and main is here
    call.cancel()
    finish(call)
    assertEquals(emptyList<String>(), host.redeemed)
  }

  @Test fun cancelling_the_caller_cancels_the_host_providers_own_work() {
    val outcome = CompletableDeferred<Throwable>()
    Contracts.provide(Loyalty, object : LoyaltyProvider {
      override val points = ProvidedValue(1.0)
      override suspend fun redeem(code: String) = try { delay(10_000) } catch (error: CancellationException) { outcome.complete(error); throw error }
    })
    val call = CoroutineScope(Dispatchers.Default).async { withTimeoutOrNull(100) { Contracts.consume(Loyalty).redeem("R") } }
    assertNull(finish(call).getCompleted())
    finish(outcome)
  }

  @Test fun test_hash_checkConsume_mismatch_throwsContractMismatch() {
    val error = expectFailure { ContractCore.checkConsume(Shop, "0bad") }
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Shop.hash), error.reason)
    val message = error.message!!
    assertTrue(message, message.startsWith("contracts-failure{"))
    assertTrue(message, message.contains("\"reason\":\"contract-mismatch\""))
    assertTrue(message, message.contains("\"bundleHash\":\"0bad\""))
    assertTrue(message, message.contains("\"binaryHash\":\"${Shop.hash}\""))
  }

  @Test fun test_hash_checkConsume_match_passes() {
    ContractCore.checkConsume(Shop, Shop.hash)
  }

  @Test fun test_hash_refusedLine_rule1_givesContractMismatch() {
    expectFailure { ContractCore.provideFromJS(Orders, "0bad", ordersFunctions { true }, "S1", true) }
    val explicit = Contracts.consume(Orders, surface = "S1")
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Orders.hash), expectFailure { explicit.showOrder("A-1") }.reason)
  }

  @Test fun test_hash_provideFromJS_mismatch_storesRefusedLine_andThrows() {
    val error = expectFailure { ContractCore.provideFromJS(Orders, "0bad", ordersFunctions { true }, null, true) }
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Orders.hash), error.reason)
    assertTrue(error.message!!.contains("contracts-failure{"))
    val consume = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Orders.hash), consume.reason)
  }

  @Test fun react_throw_becomes_provider_failed() {
    val functions = ordersFunctions { throw ContractCore.providerFailed(Orders, "showOrder", RuntimeException("JS said no\n    at showOrder (main.js:1:2)")) }
    ContractCore.provideFromJS(Orders, Orders.hash, functions, null, true)
    val error = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(ContractFailureReason.ProviderFailed("JS said no\n    at showOrder (main.js:1:2)"), error.reason)
    assertEquals("Orders", error.contract)
    assertEquals("showOrder", error.member)
  }

  /** A host provider's error is typed like a JavaScript one, so a JS consumer gets the marker. */
  @Test fun host_provider_error_becomes_provider_failed() {
    Contracts.provide(Loyalty, object : LoyaltyProvider {
      override val points = ProvidedValue(1.0)
      override suspend fun redeem(code: String) = throw IllegalStateException("host broke $code")
    })
    Contracts.provide(Orders, object : OrdersProvider {
      override fun showOrder(id: String): Boolean = throw IllegalArgumentException("no order $id")
    })
    val sync = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(ContractFailureReason.ProviderFailed("no order A-1"), sync.reason)
    assertEquals("showOrder", sync.member)
    assertTrue(sync.message!!.startsWith("contracts-failure{"))
    val promise = launch { Contracts.consume(Loyalty).redeem("R") }.failure as ContractException
    assertEquals(ContractFailureReason.ProviderFailed("host broke R"), promise.reason)
    assertEquals("Loyalty", promise.contract)
  }

  /**
   * Only errors that crossed from JavaScript are read for the marker. A host provider whose own message carries
   * one (for example a forwarded server text) fails as `ProviderFailed` with that message, for this contract.
   */
  @Test fun host_provider_message_with_the_marker_stays_provider_failed() {
    val forwarded = ContractException("Coupons", "apply", ContractFailureReason.NoProvider).message!!
    assertTrue(forwarded.startsWith("contracts-failure{"))
    Contracts.provide(Orders, object : OrdersProvider {
      override fun showOrder(id: String): Boolean = throw IllegalStateException(forwarded)
    })
    Contracts.provide(Loyalty, object : LoyaltyProvider {
      override val points = ProvidedValue(1.0)
      override suspend fun redeem(code: String) = throw IllegalStateException(forwarded)
    })
    val sync = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(ContractFailureReason.ProviderFailed(forwarded), sync.reason)
    assertEquals("Orders", sync.contract)
    assertEquals("showOrder", sync.member)
    // What a JavaScript consumer of this host line reads back: the outer payload, not the forwarded one.
    val crossed = Wire.fromJavaScript("Other", "other", sync.message!!)
    assertEquals(ContractFailureReason.ProviderFailed(forwarded), crossed.reason)
    assertEquals("Orders", crossed.contract)
    assertEquals("showOrder", crossed.member)
    val promise = launch { Contracts.consume(Loyalty).redeem("R") }.failure as ContractException
    assertEquals(ContractFailureReason.ProviderFailed(forwarded), promise.reason)
    assertEquals("Loyalty", promise.contract)
    assertEquals("redeem", promise.member)
  }

  @Test fun exception_does_not_use_throwable_cause() {
    val error = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(ContractFailureReason.NoProvider, error.reason)
    assertNull(error.cause)
    val failed = ContractCore.providerFailed(Orders, "showOrder", IllegalStateException("x")) as ContractException
    assertNull(failed.cause)
  }

  @Test fun exception_records_no_stack_trace() {
    val error = expectFailure { Contracts.consume(Orders).showOrder("A-1") }
    assertEquals(0, error.stackTrace.size)
    assertTrue(!error.toString().contains("\tat "))
  }
}
