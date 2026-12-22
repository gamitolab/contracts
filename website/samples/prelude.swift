// What the samples of the documentation take from the reader's own app.
import AppContracts
import UIKit

@MainActor final class Auth {
  let userId = "ana"
  let isSignedIn = true
  func freshToken() async throws -> String { "" }
  func signOut() {}
}
@MainActor final class Analytics { func log(_ name: String) {} }
@MainActor final class CheckoutFlow { func present(_ order: Order) async throws -> Outcome { .paid } }
@MainActor final class Bank { func accepts(_ order: Order) async throws -> Bool { true } }
@MainActor final class Badge { var count = 0 }
@MainActor final class TabBar { var badge = 0 }

@MainActor final class CheckoutViewController: UIViewController {
  convenience init(order: Order, done: @escaping (Bool) -> Void) { self.init(nibName: nil, bundle: nil) }
}
@MainActor final class PaymentViewController: UIViewController {
  convenience init(total: Double, done: @escaping (CheckoutResult) -> Void) { self.init(nibName: nil, bundle: nil) }
}

@MainActor final class AppShop: ShopProvider {
  let session = ProvidedValue(Session(userId: "", signedIn: false))
  init(auth: Auth? = nil) {}
  func translate(key: String) -> String { key }
  func openCheckout(order: Order) async throws -> Outcome { .paid }
  func trackEvent(name: String) {}
}
@MainActor final class OrderLinks: ShellProvider { func ready() {} }
@MainActor final class AppStores: StoresProvider { let selected = ProvidedValue("") }

@MainActor let auth = Auth()
@MainActor let analytics = Analytics()
@MainActor let checkout = CheckoutFlow()
@MainActor let bank = Bank()
@MainActor let badge = Badge()
@MainActor let tabBar = TabBar()
@MainActor let navigation = UINavigationController()
@MainActor let ordersScreen = UIViewController()
@MainActor let shop = AppShop()
@MainActor let session = shop.session
@MainActor let stores = AppStores()
@MainActor let orders = Contracts.consume(Orders.self)
let order = Order(id: "A-42", total: 24)

@MainActor func showNativeOrder(_ id: String) {}
