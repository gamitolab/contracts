@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Values and relays. Names follow the Swift tests'. */
class ValuesTest {
  private lateinit var h: Harness
  private val seen = ArrayList<Double>()

  @Before fun setUp() {
    h = Harness()
  }

  private fun points() = Contracts.consume(Loyalty).points

  @Test fun test_relay_followsProviderChange_notifiesOnce() {
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    points().addListener { seen += it }
    Contracts.provide(Loyalty, HostLoyalty(2.0))
    assertEquals(listOf(2.0), seen)
    assertEquals(2.0, points().current, 0.0)
  }

  @Test fun test_relay_noNotificationWhenValueEqual() {
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    points().addListener { seen += it }
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    assertEquals(emptyList<Double>(), seen)
  }

  @Test fun test_relay_followsActivityChange() {
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    val js = FakeJsValue(3.0)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), "S2", true)
    h.activity.set("S2", isActive = false)
    points().addListener { seen += it }
    assertEquals(emptyList<Double>(), seen)
    h.activity.set("S2", isActive = true)
    assertEquals(listOf(3.0), seen)
    h.activity.set("S2", isActive = false)
    assertEquals(listOf(3.0, 1.0), seen)
  }

  @Test fun test_relay_survivesNoProvider() {
    val first = Contracts.provide(Loyalty, HostLoyalty(1.0))
    points().addListener { seen += it }
    first.withdraw()
    assertEquals(ContractFailureReason.NoProvider, expectFailure { points().current }.reason)
    Contracts.provide(Loyalty, HostLoyalty(4.0))
    assertEquals(listOf(4.0), seen)
  }

  @Test fun test_relay_droppedWhenLastListenerRemoved() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val a = points().addListener { seen += it }
    val b = points().addListener { seen += it }
    assertEquals(1, h.runtime.relayCount)
    assertEquals(1, host.points.listenerCount)
    a.remove()
    assertEquals(1, h.runtime.relayCount)
    b.remove()
    b.remove()
    assertEquals(0, h.runtime.relayCount)
    assertEquals(0, host.points.listenerCount)
    host.points.set(9.0)
    assertEquals(emptyList<Double>(), seen)

    val js = FakeJsValue(5.0)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), "S1", true)
    val explicit = Contracts.consume(Loyalty, surface = "S1").points
    val third = explicit.addListener { seen += it }
    assertEquals(1, h.runtime.relayCount)
    third.remove()
    assertEquals(0, h.runtime.relayCount)
    js.change(6.0) // the relay no longer hears it; the line's cache does
    assertEquals(emptyList<Double>(), seen)
    assertEquals(6.0, explicit.current, 0.0)
  }

  @Test fun test_providedValue_notifiesListenersOnMain() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val threads = ArrayList<Thread>()
    val other = ArrayList<Double>()
    points().addListener { seen += it; threads += Thread.currentThread() }
    Contracts.consume(Loyalty).points.addListener { other += it; threads += Thread.currentThread() }
    host.points.set(5.0)
    assertEquals(listOf(5.0), seen)
    assertEquals(listOf(5.0), other)
    assertTrue(threads.all { it === Thread.currentThread() })
    host.points.set(5.0)
    assertEquals(listOf(5.0), seen)
  }

  @Test fun test_hostValue_currentReadsProvider() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    assertEquals(1.0, points().current, 0.0)
    host.points.set(3.0)
    assertEquals(3.0, points().current, 0.0)
  }

  @Test fun test_providedValue_setEqual_noNotification() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    points().addListener { seen += it }
    host.points.set(1.0)
    assertEquals(emptyList<Double>(), seen)
  }

  @Test fun test_addListener_offMain_registersOnMain() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    val threads = ArrayList<Thread>()
    var subscription: ValueSubscription? = null
    assertEquals(null, offMain { subscription = points().addListener { seen += it; threads += Thread.currentThread() } })
    assertEquals(0, h.runtime.relayCount)
    h.main.drain()
    assertEquals(1, h.runtime.relayCount)
    host.points.set(2.0)
    assertEquals(listOf(2.0), seen)
    assertTrue(threads.all { it === Thread.currentThread() })
    offMain { subscription!!.remove() }
    h.main.drain()
    assertEquals(0, h.runtime.relayCount)
  }

  @Test fun providedValue_set_offMain_throwsWrongThread() {
    val host = HostLoyalty(1.0)
    Contracts.provide(Loyalty, host)
    points().addListener { seen += it }
    val error = offMain { host.points.set(2.0) }
    assertTrue(error is ContractException)
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
    assertEquals(1.0, host.points.value, 0.0)
    assertEquals(emptyList<Double>(), seen)
  }

  @Test fun test_reactValue_cachedAfterFirstRead_andNotified() {
    val js = FakeJsValue(1.0)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), null, true)
    assertEquals(1.0, points().current, 0.0)
    assertEquals(1.0, points().current, 0.0)
    assertEquals(1, js.reads)
    points().addListener { seen += it }
    points().addListener { }
    assertEquals(1, js.subscriptions)
    js.change(2.0)
    assertEquals(listOf(2.0), seen)
    assertEquals(2.0, points().current, 0.0)
    assertEquals(1, js.reads)
    js.change(2.0)
    assertEquals(listOf(2.0), seen)
  }

  @Test fun test_reactValue_withdraw_unsubscribesUpstream() {
    val js = FakeJsValue(1.0)
    val line = ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), null, true)
    points().addListener { seen += it }
    assertEquals(1, js.listeners.size)
    line.withdraw()
    assertEquals(0, js.listeners.size)
  }

  @Test fun test_valueCurrent_offMain_throwsWrongThread() {
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    val error = offMain { points().current }
    assertEquals(ContractFailureReason.WrongThread, (error as ContractException).reason)
  }

  @Test fun explicit_value_follows_its_own_id_only() {
    val js = FakeJsValue(7.0)
    ContractIntegration.setSurface("S1", isActive = false)
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(js.source(Loyalty, "points")), "S1", true)
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    val explicit = Contracts.consume(Loyalty, surface = "S1").points
    assertEquals(7.0, explicit.current, 0.0)
    assertEquals(1.0, points().current, 0.0)
  }

  /** A React value whose first read fails leaves the relay unattached, and the next change of inputs retries. */
  @Test fun relay_retries_after_a_failed_first_read() {
    var failing = true
    val subscriptions = ArrayList<(Double) -> Unit>()
    val source = ContractCore.jsValue(null, Loyalty, "points", read = {
      if (failing) throw IllegalStateException("not ready") else 4.0
    }, subscribe = { onChange ->
      if (failing) throw IllegalStateException("cannot subscribe")
      subscriptions += onChange
      val remove: () -> Unit = { subscriptions -= onChange }
      remove
    })
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(source), null, true)
    points().addListener { seen += it }
    assertEquals(emptyList<Double>(), seen)
    failing = false
    h.activity.set("S9", isActive = true) // any change of inputs
    assertEquals(listOf(4.0), seen)
    subscriptions.toList().forEach { it(5.0) }
    assertEquals(listOf(4.0, 5.0), seen)
  }

  @Test fun test_hostProvide_replacement_isAtomicForListeners() {
    ContractCore.provideFromJS(Loyalty, Loyalty.hash, loyaltyFunctions(FakeJsValue(5.0).source(Loyalty, "points")), null, true)
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    points().addListener { seen += it }
    assertEquals(1.0, points().current, 0.0)
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    assertEquals(emptyList<Double>(), seen)
    Contracts.provide(Loyalty, HostLoyalty(2.0))
    assertEquals(listOf(2.0), seen)
  }

  @Test fun test_optionalValue_nilTransitions() {
    val host = object : MaybeProvider { override val note = ProvidedValue<String?>(null) }
    val line = Contracts.provide(Maybe, host)
    val received = ArrayList<String?>()
    val subscription = Contracts.consume(Maybe).note.addListener { received += it }
    assertEquals(null, Contracts.consume(Maybe).note.current)
    for (next in listOf(null, "a", "a", null, null)) host.note.set(next)
    assertEquals(listOf("a", null), received)
    subscription.remove()
    line.withdraw()

    val js = FakeJsValue<String?>(null)
    ContractCore.provideFromJS(Maybe, Maybe.hash, MaybeFunctions(js.source(Maybe, "note")), null, true)
    val fromJs = ArrayList<String?>()
    Contracts.consume(Maybe).note.addListener { fromJs += it }
    assertEquals(null, Contracts.consume(Maybe).note.current)
    for (next in listOf(null, "b", "b", null, null)) js.change(next)
    assertEquals(listOf("b", null), fromJs)
  }

  @Test fun byte_arrays_compare_by_content() {
    assertTrue(valuesEqual(byteArrayOf(1, 2), byteArrayOf(1, 2)))
    assertFalse(valuesEqual(byteArrayOf(1, 2), byteArrayOf(2, 1)))
    assertTrue(valuesEqual(null, null))
    assertTrue(valuesEqual(Session("u", true), Session("u", true)))
    assertFalse(valuesEqual(Session("u", true), Session("u", false)))
  }

  @Test fun consumed_value_type_is_the_public_one() {
    Contracts.provide(Loyalty, HostLoyalty(1.0))
    assertSame(ConsumedValue::class.java, points().javaClass)
  }

  /** A listener that changes the value again: nobody is left with the value in between. */
  @Test fun providedValue_setAgainByAListener_everyListenerEndsWithTheLastValue() {
    val host = HostLoyalty(0.0)
    Contracts.provide(Loyalty, host)
    val last = DoubleArray(4)
    repeat(4) { i -> points().addListener { last[i] = it; if (it > 10.0) host.points.set(10.0) } }
    host.points.set(11.0)
    assertEquals(List(4) { 10.0 }, last.toList())
  }

  @Test fun listener_removedByAnotherOne_hearsNothingAfterRemove() {
    val host = HostLoyalty(0.0)
    Contracts.provide(Loyalty, host)
    val subscriptions = ArrayList<ValueSubscription>()
    points().addListener { subscriptions.forEach { it.remove() } }
    subscriptions += points().addListener { seen += it }
    host.points.set(1.0)
    assertEquals(emptyList<Double>(), seen)
  }
}
