@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The marked-JSON convention in both directions. */
class WireTest {
  private val marked = Regex("contracts-failure(\\{[^{}]*\\})")

  /** Exactly what the JS runtime's `providerFailure` produces (src/runtime/errors.ts): braces escaped as {. */
  private val fromB3 =
    "contracts-failure{\"v\":1,\"reason\":\"provider-failed\",\"contract\":\"Orders\",\"member\":\"showOrder\"," +
      "\"message\":\"refused \\u007bA-1\\u007d \\\"now\\\"\\nline 2\"} refused {A-1} \"now\"\nline 2"

  @Test fun test_wire_parser_readsJSProviderFailure_withSurroundingText() {
    val raw = "com.margelo.nitro.core.JSException: Error: $fromB3\n    at showOrder (main.js:17359:40)\n\tat com.example.Foo.bar(Foo.kt:1)"
    val error = Wire.fromJavaScript("Shop", "translate", raw)
    assertEquals(ContractFailureReason.ProviderFailed("refused {A-1} \"now\"\nline 2"), error.reason)
    assertEquals("Orders", error.contract)
    assertEquals("showOrder", error.member)
  }

  @Test fun test_wire_parser_noMarker_wholeTextIsMessage() {
    val raw = "Error: loadOrder rejected REJECT"
    val error = Wire.fromJavaScript("Orders", "loadOrder", raw)
    assertEquals(ContractFailureReason.ProviderFailed(raw), error.reason)
    assertEquals("Orders", error.contract)
    assertEquals("loadOrder", error.member)
  }

  @Test fun test_wire_roundTrip_allReasons() {
    val reasons = listOf(
      ContractFailureReason.NoProvider,
      ContractFailureReason.NotProvidedHere("S1"),
      ContractFailureReason.ContractMismatch("aa", "bb"),
      ContractFailureReason.RuntimeGone,
      ContractFailureReason.WrongThread,
      ContractFailureReason.ProviderFailed("x {y} \"z\"\n\t\\ é"),
    )
    for (reason in reasons) {
      val message = Wire.message("Shop", "translate", reason)
      assertEquals(1, Regex("contracts-failure").findAll(message).count())
      val back = Wire.fromJavaScript("Other", "other", message)
      assertEquals(reason, back.reason)
      assertEquals("Shop", back.contract)
      assertEquals("translate", back.member)
    }
  }

  @Test fun test_wire_producer_matchesJSShape() {
    val message = Wire.message("Shop", null, ContractFailureReason.ProviderFailed("a {b} c"))
    val json = marked.find(message)!!.groupValues[1]
    assertTrue(json, json.startsWith("{\"v\":1,\"reason\":\"provider-failed\",\"contract\":\"Shop\",\"member\":null"))
    assertTrue(json.endsWith("}"))
    assertTrue(message, message.substring(message.indexOf(json) + json.length).startsWith(" "))
    val payload = Wire.parse(message)!!
    assertEquals("a {b} c", payload["message"])
    assertNull(payload["member"])
    assertEquals(1L, payload["v"])
  }

  @Test fun test_wire_producer_escapesBraces() {
    val message = Wire.message("Shop", "translate", ContractFailureReason.ProviderFailed("{\"a\":{}} }{"))
    val json = marked.find(message)!!.groupValues[1]
    assertTrue(json, json.contains("\\u007b\\\"a\\\":\\u007b\\u007d\\u007d \\u007d\\u007b"))
    assertEquals(json.length, json.indexOf('}') + 1)
    assertEquals("{\"a\":{}} }{", Wire.parse(message)!!["message"])
  }

  @Test fun mismatch_carries_both_hashes_and_others_do_not() {
    val mismatch = Wire.parse(Wire.message("Shop", null, ContractFailureReason.ContractMismatch("aa", "bb")))!!
    assertEquals("aa", mismatch["bundleHash"])
    assertEquals("bb", mismatch["binaryHash"])
    val other = Wire.parse(Wire.message("Shop", null, ContractFailureReason.NoProvider))!!
    assertTrue(!other.containsKey("bundleHash") && !other.containsKey("binaryHash"))
    assertEquals("no-provider", other["reason"])
  }

  @Test fun unreadable_or_unknown_payloads() {
    assertNull(Wire.parse("contracts-failure{not json} x"))
    assertNull(Wire.parse("no marker here"))
    val unknown = Wire.fromJavaScript("Shop", "m", "contracts-failure{\"v\":1,\"reason\":\"something-new\",\"message\":\"m1\"} m1")
    assertEquals(ContractFailureReason.ProviderFailed("m1"), unknown.reason)
    val broken = "contracts-failure{oops} words"
    assertEquals(ContractFailureReason.ProviderFailed(broken), Wire.fromJavaScript("Shop", "m", broken).reason)
  }

  @Test fun test_providerFailed_fromJSMarkedError() {
    val error = ContractCore.providerFailed(Shop, "translate", RuntimeException(fromB3)) as ContractException
    assertEquals(ContractFailureReason.ProviderFailed("refused {A-1} \"now\"\nline 2"), error.reason)
    val plain = ContractCore.providerFailed(Shop, "translate", RuntimeException("plain")) as ContractException
    assertEquals(ContractFailureReason.ProviderFailed("plain"), plain.reason)
    assertEquals("Shop", plain.contract)
  }

  /**
   * JavaScript's collector takes a promise that nothing can settle any more, and each Nitro line ends the wait in words
   * of its own.
   */
  @Test fun a_promise_react_dropped_says_so() {
    fun reason(text: String) = (ContractCore.providerFailed(Shop, "translate", RuntimeException(text)) as ContractException).reason
    val dropped = ContractFailureReason.ProviderFailed("React dropped the promise without an answer.")
    assertEquals(dropped, reason("Timeouted! margelo::nitro::Promise<std::string> was destroyed in native."))
    assertEquals(dropped, reason("Timeouted! Promise<void> was destroyed in native."))
    assertEquals(dropped, reason("Timeouted: Promise<std::string> was destroyed!"))
    assertEquals(ContractFailureReason.ProviderFailed("The Promise<void> was destroyed"), reason("The Promise<void> was destroyed"))
  }

  /** The sentences after the object are the JS runtime's (`describe` in src/runtime/errors.ts), word for word. */
  @Test fun sentences_match_the_js_runtime() {
    fun after(reason: ContractFailureReason, member: String? = "translate") =
      Wire.message("Shop", member, reason).substringAfter("} ")
    assertEquals("Nobody provides Shop.translate.", after(ContractFailureReason.NoProvider))
    assertEquals("The addressed screen does not provide Shop.translate.", after(ContractFailureReason.NotProvidedHere("S1")))
    assertEquals(
      "Contract Shop does not match: bundle aa, binary bb. Rebuild the one that is out of date.",
      after(ContractFailureReason.ContractMismatch("aa", "bb"), member = null),
    )
    assertEquals("The runtime that served Shop.translate is gone.", after(ContractFailureReason.RuntimeGone))
    assertEquals("Shop.translate was called synchronously off the main thread.", after(ContractFailureReason.WrongThread))
    assertEquals("boom {x}", after(ContractFailureReason.ProviderFailed("boom {x}")))
  }

  @Test fun parser_without_message_key_uses_the_text_after_the_object_and_keeps_a_null_member() {
    val error = Wire.fromJavaScript("Shop", "translate", "x contracts-failure{\"v\":1,\"reason\":\"provider-failed\",\"member\":null} it broke")
    assertEquals(ContractFailureReason.ProviderFailed("it broke"), error.reason)
    assertEquals(null, error.member)
    assertEquals("Shop", error.contract)
  }

  /** The messages a JavaScript throw gives on Android, as recorded on a device, with the marker and without it. */
  @Test fun test_wire_parser_readsRecordedC0H4Shapes() {
    val marked = "contracts-failure{\"v\":1,\"reason\":\"provider-failed\",\"contract\":\"Orders\",\"member\":\"showOrder\",\"message\":\"showOrder refused THROW\"} showOrder refused THROW"
    val expected = ContractFailureReason.ProviderFailed("showOrder refused THROW")
    val sync = marked + "\n\nError: " + marked + "\n    at showOrder (<app data>/HostJS/main.js:17359:40)"
    assertEquals(expected, Wire.fromJavaScript("Orders", "showOrder", sync).reason)
    assertEquals(expected, Wire.fromJavaScript("Orders", "showOrder", "Error: $marked").reason)
    val legacy = "showOrder refused THROW\n\nError: showOrder refused THROW\n    at showOrder (<app data>/HostJS/main.js:17359:40)"
    val error = ContractCore.providerFailed(Orders, "showOrder", RuntimeException(legacy)) as ContractException
    assertEquals(ContractFailureReason.ProviderFailed(legacy), error.reason)
    assertEquals("Orders", error.contract)
    assertEquals("showOrder", error.member)
  }

  @Test fun a_library_failure_passed_through_is_kept() {
    val inner = ContractException("Orders", "showOrder", ContractFailureReason.NoProvider)
    assertTrue(ContractCore.providerFailed(Shop, "translate", inner) === inner)
  }
}
