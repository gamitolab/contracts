/** What the samples of the documentation take from the reader's own app. */
package samples.prelude

import appcontracts.CheckoutResult
import appcontracts.Order
import appcontracts.Orders
import appcontracts.Outcome
import appcontracts.Session
import appcontracts.ShellProvider
import appcontracts.ShopProvider
import appcontracts.StoresProvider
import com.gamitolab.contracts.Contracts
import com.gamitolab.contracts.ProvidedValue

class Auth(val userId: String = "ana", val isSignedIn: Boolean = true) {
  suspend fun freshToken() = ""
  fun signOut() {}
}
class Analytics { fun log(name: String) {} }
class Strings { fun get(key: String): String = key }
class CheckoutFlow { suspend fun present(order: Order): Outcome = Outcome.PAID }
class Bank { suspend fun accepts(order: Order) = true }
class Badge { var count = 0 }
class TabBar { var badge = 0 }
class CheckoutScreen { fun open(order: Order, done: (Boolean) -> Unit) {} }
class PaymentScreen { fun show(total: Double, done: (CheckoutResult) -> Unit) {} }

class AppShop(auth: Auth? = null) : ShopProvider {
  override val session = ProvidedValue(Session(userId = "", signedIn = false))
  override fun translate(key: String) = key
  override suspend fun openCheckout(order: Order) = Outcome.PAID
  override fun trackEvent(name: String) {}
}
class OrderLinks : ShellProvider { override fun ready() {} }
class AppStores : StoresProvider { override val selected = ProvidedValue("") }

val auth = Auth()
val analytics = Analytics()
val strings = Strings()
val checkout = CheckoutFlow()
val bank = Bank()
val badge = Badge()
val tabBar = TabBar()
val checkoutScreen = CheckoutScreen()
val shop = AppShop()
val session = shop.session
val stores = AppStores()
val orders = Contracts.consume(Orders)
val order = Order(id = "A-42", total = 24.0)

fun showNativeOrder(id: String) {}
