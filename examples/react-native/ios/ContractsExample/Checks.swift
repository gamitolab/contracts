import AppContracts
import React
import UIKit

/// What the app provides to React.
@MainActor
final class AppShop: ShopProvider {
  struct Declined: Error, CustomStringConvertible { let description: String }

  let session = ProvidedValue(Session(userId: "u-1", signedIn: false))
  private var events = 0
  private(set) var slowAnswers = 0

  func translate(key: String) -> String { key == "hello" ? "hola" : key }
  func quote(order: Order) -> Quote { Quote(subtotal: order.total, tax: order.total * 0.21) }
  func getAccessToken() async throws -> String {
    try await Task.sleep(nanoseconds: 20_000_000)
    return "token-1"
  }
  func trackEvent(name: String) { events += 1 }
  func eventCount() -> Double { Double(events) }
  func failLater(reason: String) async throws -> String { throw Declined(description: reason) }
  func slow() async throws -> String {
    try await Task.sleep(nanoseconds: 1_000_000_000)
    slowAnswers += 1
    return "late"
  }
}

/// Runs every kind of call from the app to React once React is ready, and prints one line per check.
@MainActor
final class Checks: ResultsProvider {
  private let navigation: UINavigationController
  private let screen: (String) -> UIViewController
  private let shop = AppShop()
  private let orders = Contracts.consume(Orders.self)
  private var waiting: [String: CheckedContinuation<Void, Never>] = [:]
  private var failed = 0

  init(navigation: UINavigationController, screen: @escaping (String) -> UIViewController) {
    self.navigation = navigation
    self.screen = screen
    Contracts.provide(Shop.self, shop)
    Contracts.provide(Results.self, self)
    Task {
      await ready("A")
      await run()
      line("DONE failed=\(failed)")
    }
  }

  func report(check: String, passed: Bool, detail: String) {
    if !passed { failed += 1 }
    line("\(passed ? "PASS" : "FAIL") \(check) \(detail)")
  }

  func ready(screen: String) { waiting.removeValue(forKey: screen)?.resume() }

  private func ready(_ screen: String) async { await withCheckedContinuation { waiting[screen] = $0 } }
  private func line(_ text: String) { NSLog("%@", "[contracts] \(text)") }
  private func settle(_ seconds: Double = 0.7) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

  private func check(_ name: String, _ body: () async throws -> String?) async {
    let start = Date()
    do {
      let problem = try await body()
      let time = String(format: "%.1f ms", Date().timeIntervalSince(start) * 1000)
      report(check: "app.\(name)", passed: problem == nil, detail: problem ?? time)
    } catch { report(check: "app.\(name)", passed: false, detail: "\(error)") }
  }

  private func expect<T: Equatable>(_ value: T, _ expected: T) -> String? { value == expected ? nil : "expected \(expected), got \(value)" }

  private func run() async {
    await check("sync") { expect(try orders.whoAnswers(), "screen:A") }
    await check("nested-react-calls-the-app") { expect(try orders.greet(key: "hello"), "screen:A says hola") }
    await check("promise") { expect(try await orders.summarize(order: Order(id: "A-1", total: 5, items: ["a", "b"])), Summary(id: "A-1", lines: 2)) }
    await check("void-keeps-order") {
      for i in 0..<20 { try orders.note(text: "\(i)") }
      return expect(try orders.notes(), (0..<20).map(String.init))
    }
    await check("failure") {
      do { return "answered \(try orders.fail(reason: "sold out"))" } catch let error as ContractError {
        return expect(error.reason, .providerFailed(message: "sold out"))
      }
    }
    await check("value") { expect(try orders.cartCount.current, 3) }
    await check("host-value-reaches-react") {
      shop.session.set(Session(userId: "u-2", signedIn: true))
      await settle()
      return nil
    }
    await check("speed") {
      let start = Date()
      for _ in 0..<1000 { _ = try orders.whoAnswers() }
      report(check: "app.timing", passed: true, detail: String(format: "1000 sync calls %.1f ms", Date().timeIntervalSince(start) * 1000))
      return nil
    }
    await check("react-native-blocks-on-main-meanwhile") { expect(try orders.hopToMain(), "hopped") }

    navigation.pushViewController(screen("B"), animated: false)
    await ready("B")
    await settle()
    await check("visible-screen-answers") { expect(try orders.whoAnswers(), "screen:B") }
    await check("named-surface") {
      guard let id = navigation.viewControllers[0].view.contractSurfaceId else { return "screen A has no surface id" }
      return expect(try Contracts.consume(Orders.self, surface: id).whoAnswers(), "screen:A")
    }
    let covered = navigation.viewControllers[0].view.contractSurfaceId.map { Contracts.consume(Orders.self, surface: $0) }
    let before = try? covered?.renders()
    await check("covered-screen-does-not-render") {
      for name in ["u-3", "u-4", "u-5"] { shop.session.set(Session(userId: name, signedIn: true)); await settle(0.1) }
      return expect(try covered?.renders(), before)
    }
    navigation.popViewController(animated: false)
    await settle()
    await check("shown-again-it-renders-once") { expect(try covered?.renders(), before.map { $0 + 1 }) }
    await check("back-to-the-first-screen") { expect(try orders.whoAnswers(), "screen:A") }
    navigation.pushViewController(UIViewController(), animated: false)
    await settle()
    await check("module-answers-when-no-screen-is-visible") { expect(try orders.whoAnswers(), "module") }
    navigation.popViewController(animated: false)
    await settle()

    shop.session.set(Session(userId: "u-1", signedIn: false))
    let pending = Task { try await orders.never() }
    try? orders.askSlow()
    await settle(0.2)
    await check("reload-fails-the-call-in-flight") {
      RCTTriggerReloadCommandListeners("contracts example")
      do { return "answered \(try await pending.value)" } catch let error as ContractError { return expect(error.reason, .runtimeGone) }
    }
    await ready("A")
    await settle()
    await check("after-a-reload-react-answers-again") { expect(try orders.whoAnswers(), "screen:A") }
    await check("after-a-reload-values-flow") { expect(try orders.cartCount.current, 3) }
    await settle(1)
    await check("a-late-answer-to-the-runtime-that-ended-is-dropped") {
      try expect(shop.slowAnswers, 1) ?? expect(orders.whoAnswers(), "screen:A")
    }
  }
}
