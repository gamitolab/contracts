@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.Loyalty
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/** What only the adapters for Nitro 0.37 call: failures as text, and values whose changes JavaScript announces. */
class Nitro037Test {
  private lateinit var h: Harness

  @Before fun start() {
    h = Harness()
  }

  private fun reasonOf(body: () -> Unit): ContractFailureReason? = try {
    body()
    null
  } catch (error: ContractException) {
    error.reason
  }

  private fun answer(value: String?, error: String?) = ContractCore.callJS(null, Loyalty, "redeem") { ContractCore.unwrap(value, error) }

  @Test fun `an answer is the value, or the failure JavaScript handed over`() {
    assertEquals("hola", answer("hola", null))
    assertEquals(ContractFailureReason.ProviderFailed("sold out"), reasonOf { answer(null, "sold out") })
    val marked = ContractException("Loyalty", "redeem", ContractFailureReason.NoProvider).message
    assertEquals(ContractFailureReason.NoProvider, reasonOf { answer(null, marked) })
    assertEquals(ContractFailureReason.ProviderFailed("It answered without a value."), reasonOf { answer(null, null) })
  }

  @Test fun `a call without an answer throws the failure`() {
    ContractCore.sendToJS(null, Loyalty, "redeem") { ContractCore.check(null) }
    assertEquals(ContractFailureReason.ProviderFailed("no"), reasonOf { ContractCore.sendToJS(null, Loyalty, "redeem") { ContractCore.check("no") } })
  }

  @Test fun `an announced change is read and delivered, until the provider leaves`() {
    val changes = ValueChanges()
    var value = 1.0
    val functions = loyaltyFunctions(ContractCore.jsValue(null, Loyalty, "points", changes) { value })
    val provision = ContractCore.provideFromJS(Loyalty, Loyalty.hash, functions, null, true)
    val seen = ArrayList<Double>()
    val points = Contracts.consume(Loyalty).points
    points.addListener { seen += it }
    assertEquals(1.0, points.current, 0.0)

    value = 2.0
    changes.changed("points")
    changes.changed("points")
    changes.changed("another")
    assertEquals(listOf(2.0), seen)

    provision.withdraw()
    value = 3.0
    changes.changed("points")
    assertEquals(listOf(2.0), seen)
  }
}
