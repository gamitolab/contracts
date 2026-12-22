package com.gamitolab.contracts.example

import android.util.Log
import appcontracts.Id
import appcontracts.Label
import appcontracts.Order
import appcontracts.Orders
import appcontracts.Payment
import appcontracts.Quote
import appcontracts.Results
import appcontracts.ResultsProvider
import appcontracts.Session
import appcontracts.Shop
import appcontracts.ShopProvider
import appcontracts.Summary
import appcontracts.Unions
import appcontracts.UnionsProvider
import com.gamitolab.contracts.ContractException
import com.gamitolab.contracts.ContractFailureReason
import com.gamitolab.contracts.Contracts
import com.gamitolab.contracts.ProvidedValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

// The same file in every example: what the app provides to React, and the checks it makes on it.

/** How an app shows its screens. The part that differs between the examples. */
interface Host {
  /** Shows a React screen over the current one. */
  fun show(screen: String)

  /** Shows a screen without React over the current one. */
  fun showNativeScreen()

  /** Goes back to the screen before. */
  fun back()

  /** The surface a screen provides its contracts from. */
  fun surfaceOf(screen: String): String?

  /** Starts a new JavaScript runtime in place of the running one. */
  fun reload()
}

/** What the app provides to React. */
class AppShop : ShopProvider {
  override val session = ProvidedValue(Session(userId = "u-1", signedIn = false))
  var events = 0
    private set
  private var bytesReceived = 0.0
  var slowAnswers = 0
    private set

  override fun translate(key: String) = if (key == "hello") "hola" else key

  override fun quote(order: Order) = Quote(subtotal = order.total, tax = order.total * 0.21)

  override suspend fun getAccessToken(): String {
    delay(20)
    return "token-1"
  }

  override fun trackEvent(name: String) {
    events += 1
  }

  override fun eventCount() = events.toDouble()

  override suspend fun failLater(reason: String): String = throw IllegalStateException(reason)

  override suspend fun slow(): String {
    delay(1000)
    slowAnswers += 1
    return "late"
  }

  override fun sum(bytes: ByteArray) = bytes.sum().toDouble()

  override fun upload(bytes: ByteArray) {
    bytesReceived += sum(bytes)
  }

  override fun received() = bytesReceived

  override suspend fun file(size: Double) = ByteArray(size.toInt()) { it.toByte() }
}

class AppUnions : UnionsProvider {
  override val payment = ProvidedValue(Payment.CASH)
  override val lastId = ProvidedValue<Id?>(Id.StringValue("u-1"))
  override val lastLabel = ProvidedValue<Label?>(null)

  override fun change(payment: Payment) = if (payment == Payment.CARD) Payment.CASH else Payment.CARD

  override fun labelOf(id: Id): Label = when (id) {
    is Id.StringValue -> Label.StringValue(id.value)
    is Id.NumberValue -> Label.NumberValue(id.value)
  }

  override suspend fun idOf(label: Label?): Id? = when (label) {
    is Label.StringValue -> Id.StringValue(label.value)
    is Label.NumberValue -> Id.NumberValue(label.value)
    null -> null
  }
}

/** Runs every kind of call from the app to React once React is ready, and prints one line per check. */
class Checks(private val scope: CoroutineScope, private val host: Host) : ResultsProvider {
  private val shop = AppShop()
  private val orders = Contracts.consume(Orders)
  private val waiting = HashMap<String, CompletableDeferred<Unit>>()
  private var failed = 0

  init {
    Contracts.provide(Shop, shop)
    Contracts.provide(Unions, AppUnions())
    Contracts.provide(Results, this)
    scope.launch {
      signal("A").await()
      run()
      line("DONE failed=$failed")
    }
  }

  override fun report(check: String, passed: Boolean, detail: String) {
    if (!passed) failed += 1
    line("${if (passed) "PASS" else "FAIL"} $check $detail")
  }

  private fun signal(screen: String) = waiting.getOrPut(screen) { CompletableDeferred() }

  override fun ready(screen: String) {
    signal(screen).complete(Unit)
  }

  private fun line(text: String) = Log.i("contracts", "[contracts] $text").let { }

  private suspend fun check(name: String, body: suspend () -> String?) {
    val start = System.nanoTime()
    val problem = try { body() } catch (error: Throwable) { error.toString() }
    report("app.$name", problem == null, problem ?: "%.1f ms".format((System.nanoTime() - start) / 1e6))
  }

  private fun <T> expect(value: T, expected: T) = if (value == expected) null else "expected $expected, got $value"

  private suspend fun run() {
    check("sync") { expect(orders.whoAnswers(), "screen:A") }
    check("nested-react-calls-the-app") { expect(orders.greet("hello"), "screen:A says hola") }
    check("promise") { expect(orders.summarize(Order("A-1", 5.0, listOf("a", "b"))), Summary("A-1", 2.0)) }
    check("unions") {
      expect(orders.describe(Id.NumberValue(7.0), null), Label.NumberValue(7.0))
        ?: expect(orders.describe(Id.NumberValue(7.0), Label.StringValue("seven")), Label.StringValue("seven"))
    }
    check("void-keeps-order") {
      repeat(20) { orders.note("$it") }
      expect(orders.notes(), List(20) { "$it" })
    }
    check("failure") {
      try {
        "answered ${orders.fail("sold out")}"
      } catch (error: ContractException) {
        expect(error.reason, ContractFailureReason.ProviderFailed("sold out"))
      }
    }
    check("buffer") { expect(orders.reversed(byteArrayOf(1, 2, 3)).toList(), listOf<Byte>(3, 2, 1)) }
    check("buffer-from-a-promise") { expect(orders.receipt(4.0).toList(), listOf<Byte>(0, 1, 2, 3)) }
    check("an-answer-comes-after-what-react-sent-before") {
      val before = shop.events
      expect(orders.announce("order"), "announced") ?: expect(shop.events, before + 1)
    }
    check("cancelling-ends-the-wait") { expect(withTimeoutOrNull(100) { orders.never() }, null) }
    check("value") { expect(orders.cartCount.current, 3.0) }
    check("host-value-reaches-react") {
      val before = orders.renders()
      shop.session.set(Session("u-2", signedIn = true))
      delay(700)
      expect(orders.renders(), before + 1)
    }
    check("speed") {
      val start = System.nanoTime()
      repeat(1000) { orders.whoAnswers() }
      report("app.timing", true, "1000 sync calls %.1f ms".format((System.nanoTime() - start) / 1e6))
      null
    }
    check("framework-blocks-on-main-meanwhile") { expect(orders.hopToMain(), "hopped") }

    host.show("B")
    signal("B").await()
    delay(700)
    check("visible-screen-answers") { expect(orders.whoAnswers(), "screen:B") }
    val first = host.surfaceOf("A") ?: return report("app.first-surface", false, "screen A has no surface")
    val covered = Contracts.consume(Orders, surface = first)
    check("named-surface") { expect(covered.whoAnswers(), "screen:A") }
    val before = covered.renders()
    check("covered-screen-does-not-render") {
      for (name in listOf("u-3", "u-4", "u-5")) {
        shop.session.set(Session(name, signedIn = true))
        delay(100)
      }
      expect(covered.renders(), before)
    }
    host.back()
    delay(700)
    check("shown-again-it-renders-once") { expect(covered.renders(), before + 1) }
    check("back-to-the-first-screen") { expect(orders.whoAnswers(), "screen:A") }
    host.showNativeScreen()
    delay(700)
    check("module-answers-when-no-screen-is-visible") { expect(orders.whoAnswers(), "module") }
    host.back()
    delay(700)

    shop.session.set(Session("u-1", signedIn = false))
    val pending = scope.async { runCatching { orders.never() } }
    orders.askSlow()
    delay(200)
    waiting.remove("A")
    check("reload-fails-the-call-in-flight") {
      host.reload()
      val failure = pending.await().exceptionOrNull() as? ContractException ?: return@check "it answered"
      expect(failure.reason, ContractFailureReason.RuntimeGone)
    }
    signal("A").await()
    delay(700)
    check("after-a-reload-react-answers-again") { expect(orders.whoAnswers(), "screen:A") }
    check("after-a-reload-values-flow") { expect(orders.cartCount.current, 3.0) }
    delay(1000)
    check("a-late-answer-to-the-runtime-that-ended-is-dropped") {
      expect(shop.slowAnswers, 1) ?: expect(orders.whoAnswers(), "screen:A")
    }
  }
}
