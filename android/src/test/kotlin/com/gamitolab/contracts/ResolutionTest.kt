@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * The four resolution rules (`ContractRuntime.resolve`; `ruleN` in a test name is resolution rule N), the list and
 * provider change for calls. Names follow the Swift tests'.
 */
class ResolutionTest {
  private lateinit var h: Harness
  private val log = ArrayList<String>()

  @Before fun setUp() {
    h = Harness()
  }

  private fun react(scope: String?, tag: String, enabled: Boolean = true): Provision =
    ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { log += tag; true }, scope, enabled)

  private fun callAny() = Contracts.consume(Orders).showOrder("A-1")

  @Test fun test_rule1_usesNamedSurfacesEnabledLine() {
    react("S1", "s1")
    react("S2", "s2")
    h.activity.set("S1", isActive = true)
    h.activity.set("S2", isActive = true)
    Contracts.consume(Orders, surface = "S1").showOrder("A-1")
    assertEquals(listOf("s1"), log)
  }

  @Test fun test_rule1_failsNotProvidedHere_andCallsNobody() {
    react("S2", "s2")
    h.activity.set("S2", isActive = true)
    val error = expectFailure { Contracts.consume(Orders, surface = "S1").showOrder("A-1") }
    assertEquals(ContractFailureReason.NotProvidedHere("S1"), error.reason)
    assertEquals("Orders", error.contract)
    assertEquals("showOrder", error.member)
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_rule1_ignoresActivity() {
    react("S1", "s1")
    h.activity.set("S1", isActive = false)
    Contracts.consume(Orders, surface = "S1").showOrder("A-1")
    assertEquals(listOf("s1"), log)
  }

  @Test fun test_rule1_ignoresDisabledLine() {
    react("S1", "s1", enabled = false)
    val error = expectFailure { Contracts.consume(Orders, surface = "S1").showOrder("A-1") }
    assertEquals(ContractFailureReason.NotProvidedHere("S1"), error.reason)
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_rule2_latestActivatedActiveSurfaceWins() {
    react("S2", "s2")
    react("S1", "s1")
    h.activity.set("S1", isActive = true)
    h.activity.set("S2", isActive = true)
    callAny()
    assertEquals(listOf("s2"), log)
  }

  @Test fun test_rule2_twoActive_contractOnlyInOlder() {
    react("S1", "s1")
    h.activity.set("S1", isActive = true)
    h.activity.set("S2", isActive = true)
    callAny()
    assertEquals(listOf("s1"), log)
  }

  @Test fun test_rule2_skipsInactiveAndDisabled() {
    react("S1", "s1")
    react("S2", "s2", enabled = false)
    react("S3", "s3")
    h.activity.set("S1", isActive = true)
    h.activity.set("S2", isActive = true)
    h.activity.set("S3", isActive = false)
    callAny()
    assertEquals(listOf("s1"), log)
  }

  @Test fun test_rule2_sameSurfaceTie_latestLine() {
    react("S1", "first")
    react("S1", "second")
    h.activity.set("S1", isActive = true)
    callAny()
    assertEquals(listOf("second"), log)
  }

  @Test fun test_rule2_followsChangingActivationOrder() {
    react("S1", "s1")
    react("S2", "s2")
    h.activity.set("S1", isActive = true)
    h.activity.set("S2", isActive = true)
    callAny()
    h.activity.set("S1", isActive = true)
    callAny()
    assertEquals(listOf("s2", "s1"), log)
  }

  @Test fun test_rule3_moduleLevelWhenNoActiveSurfaceProvides() {
    react("S1", "s1")
    h.activity.set("S1", isActive = false)
    react(null, "module")
    callAny()
    assertEquals(listOf("module"), log)
  }

  @Test fun test_rule3_transitionWindow() {
    react("S1", "outgoing")
    react("S2", "incoming")
    react(null, "module")
    h.activity.set("S1", isActive = true)
    // S1's willDisappear has run; S2's didAppear has not: neither is active.
    h.activity.set("S1", isActive = false)
    h.activity.set("S2", isActive = false)
    callAny()
    assertEquals(listOf("module"), log)
  }

  @Test fun test_rule3_latestModuleLine() {
    val host = HostOrders()
    Contracts.provide(Orders, host)
    react(null, "react module")
    callAny()
    assertEquals(listOf("react module"), log)
    assertEquals(0, host.calls)

    val later = HostOrders()
    Contracts.provide(Orders, later)
    callAny()
    assertEquals(1, later.calls)
    assertEquals(listOf("react module"), log)
  }

  @Test fun test_rule4_noProvider() {
    val error = expectFailure { callAny() }
    assertEquals(ContractFailureReason.NoProvider, error.reason)
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_rule4_refusedLineGivesContractMismatch() {
    expectFailure { ContractCore.provideFromJS(Orders, "0bad", ordersFunctions { log += "refused"; true }, "S1", true) }
    h.activity.set("S1", isActive = true)
    val error = expectFailure { callAny() }
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Orders.hash), error.reason)
    val explicit = expectFailure { Contracts.consume(Orders, surface = "S1").showOrder("A-1") }
    assertEquals(ContractFailureReason.ContractMismatch(bundleHash = "0bad", binaryHash = Orders.hash), explicit.reason)
    assertEquals(emptyList<String>(), log)
  }

  @Test fun test_resolution_runsNoProviderCode() {
    val host = HostOrders()
    Contracts.provide(Orders, host)
    react("S1", "s1")
    react(null, "module")
    h.activity.set("S1", isActive = true)
    val consumer = Contracts.consume(Orders)
    val explicit = Contracts.consume(Orders, surface = "S1")
    h.runtime.resolve("Orders", "showOrder", ConsumerTarget.AnyProvider)
    h.runtime.resolve("Orders", "showOrder", ConsumerTarget.Named("S1"))
    assertEquals(0, host.calls + log.size)
    consumer.showOrder("A-1")
    assertEquals(1, host.calls + log.size)
    explicit.showOrder("A-1")
    assertEquals(2, host.calls + log.size)
  }

  @Test fun test_hostProvide_replacesPreviousHostLine() {
    val first = HostOrders()
    val second = HostOrders()
    Contracts.provide(Orders, first)
    Contracts.provide(Orders, second)
    assertEquals(1, h.runtime.linesOf("Orders").size)
    callAny()
    assertEquals(0, first.calls)
    assertEquals(1, second.calls)
  }

  @Test fun test_provision_withdraw_removesLine() {
    val host = Contracts.provide(Orders, HostOrders())
    host.withdraw()
    assertEquals(ContractFailureReason.NoProvider, expectFailure { callAny() }.reason)
    val js = react(null, "module")
    js.withdraw()
    js.withdraw()
    assertEquals(ContractFailureReason.NoProvider, expectFailure { callAny() }.reason)
    assertEquals(0, h.runtime.linesOf("Orders").size)
  }

  @Test fun test_setEnabled_togglesLine() {
    val line = react(null, "module")
    line.setEnabled(false)
    assertEquals(ContractFailureReason.NoProvider, expectFailure { callAny() }.reason)
    line.setEnabled(true)
    callAny()
    assertEquals(listOf("module"), log)
  }

  @Test fun test_reference_followsReplacement() {
    val first = HostOrders()
    Contracts.provide(Orders, first)
    val consumer = Contracts.consume(Orders)
    val second = HostOrders()
    Contracts.provide(Orders, second)
    consumer.showOrder("A-1")
    assertEquals(0, first.calls)
    assertEquals(1, second.calls)
  }

  @Test fun test_explicitReference_followsNewLineInSameSurface() {
    val first = react("S1", "first")
    val consumer = Contracts.consume(Orders, surface = "S1")
    first.withdraw()
    react("S1", "second")
    consumer.showOrder("A-1")
    assertEquals(listOf("second"), log)
  }

  @Test fun test_explicitForm_usesNamedTarget() {
    val probe = object : Contract<Unit, ConsumerTarget, Unit>() {
      override val name = "Probe"
      override val hash = "0"
      override fun consumer(target: ConsumerTarget): ConsumerTarget = target
    }
    assertEquals(ConsumerTarget.Named("S9"), Contracts.consume(probe, surface = "S9"))
    assertEquals(ConsumerTarget.AnyProvider, Contracts.consume(probe))
  }

  @Test fun provision_off_main_throws_wrong_thread_naming_the_contract() {
    val line = react(null, "module")
    val error = offMain { line.withdraw() } as ContractException
    assertEquals(ContractFailureReason.WrongThread, error.reason)
    assertEquals("Orders", error.contract)
    callAny()
    assertEquals(listOf("module"), log)
  }

  @Test fun host_line_answers_host_consumer_directly() {
    val host = HostOrders(answer = false)
    Contracts.provide(Orders, host)
    assertEquals(false, callAny())
    assertEquals(1, host.calls)
  }

  @Test fun a_surface_nobody_reports_on_is_active_and_yields_to_a_reported_one() {
    Contracts.provide(Orders, HostOrders())
    react("S1", "silent")
    react("S2", "reported")
    h.activity.set("S2", isActive = true)
    react("S3", "silent-later")
    callAny()
    ContractIntegration.removeSurface("S2")
    callAny()
    assertEquals(listOf("reported", "silent-later"), log)
  }

  @Test fun consume_returns_a_consumer_for_any_provider() {
    val consumer = Contracts.consume(Orders)
    assertSame(OrdersConsumer::class.java, consumer.javaClass)
  }
}

fun expectFailure(block: () -> Unit): ContractException {
  try {
    block()
  } catch (error: ContractException) {
    return error
  }
  fail("expected a ContractException")
  throw AssertionError()
}
