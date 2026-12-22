import AppContracts
import Foundation

// The same file in every example: what the app provides to React, and the checks it makes on it.

/// How an app shows its screens. The part that differs between the examples.
@MainActor
protocol Host: AnyObject {
  /// Shows a React screen over the current one.
  func show(_ screen: String)
  /// Shows a screen without React over the current one.
  func showNativeScreen()
  /// Goes back to the screen before.
  func back()
  /// The surface a screen provides its contracts from.
  func surface(of screen: String) -> String?
  /// Starts a new JavaScript runtime in place of the running one.
  func reload()
}

/// What the app provides to React.
@MainActor
final class AppShop: ShopProvider {
  struct Declined: Error, CustomStringConvertible { let description: String }

  let session = ProvidedValue(Session(userId: "u-1", signedIn: false))
  private(set) var events = 0
  private var bytesReceived = 0.0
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
  func sum(bytes: Data) -> Double { bytes.reduce(0) { $0 + Double($1) } }
  func upload(bytes: Data) { bytesReceived += sum(bytes: bytes) }
  func received() -> Double { bytesReceived }
  func file(size: Double) async throws -> Data { Data(0..<UInt8(size)) }
}

@MainActor
final class AppUnions: UnionsProvider {
  let payment = ProvidedValue(Payment.cash)
  let lastId = ProvidedValue<Id?>(.string("u-1"))
  let lastLabel = ProvidedValue<Label?>(nil)

  func change(payment: Payment) -> Payment { payment == .card ? .cash : .card }
  func labelOf(id: Id) -> Label {
    switch id {
    case .string(let text): .string(text)
    case .number(let number): .number(number)
    }
  }
  func idOf(label: Label?) async throws -> Id? {
    switch label {
    case .string(let text): .string(text)
    case .number(let number): .number(number)
    case nil: nil
    }
  }
}

/// Runs every kind of call from the app to React once React is ready, and prints one line per check.
@MainActor
final class Checks: ResultsProvider {
  private weak var host: (any Host)?
  private let shop = AppShop()
  private let orders = Contracts.consume(Orders.self)
  private var waiting: [String: CheckedContinuation<Void, Never>] = [:]
  private var failed = 0

  init(host: any Host) {
    self.host = host
    Contracts.provide(Shop.self, shop)
    Contracts.provide(Unions.self, AppUnions())
    Contracts.provide(Results.self, self)
    Task {
      await ready("A")
      await run(on: host)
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

  private func run(on host: any Host) async {
    await check("sync") { expect(try orders.whoAnswers(), "screen:A") }
    await check("nested-react-calls-the-app") { expect(try orders.greet(key: "hello"), "screen:A says hola") }
    await check("promise") { expect(try await orders.summarize(order: Order(id: "A-1", total: 5, items: ["a", "b"])), Summary(id: "A-1", lines: 2)) }
    await check("unions") {
      let plain = try await orders.describe(id: .number(7), label: nil)
      let labeled = try await orders.describe(id: .number(7), label: .string("seven"))
      return expect(plain, .number(7)) ?? expect(labeled, .string("seven"))
    }
    await check("void-keeps-order") {
      for i in 0..<20 { try orders.note(text: "\(i)") }
      return expect(try orders.notes(), (0..<20).map(String.init))
    }
    await check("failure") {
      do { return "answered \(try orders.fail(reason: "sold out"))" } catch let error as ContractError {
        return expect(error.reason, .providerFailed(message: "sold out"))
      }
    }
    await check("buffer") { expect(try orders.reversed(bytes: Data([1, 2, 3])), Data([3, 2, 1])) }
    await check("buffer-from-a-promise") { expect(try await orders.receipt(size: 4), Data([0, 1, 2, 3])) }
    await check("an-answer-comes-after-what-react-sent-before") {
      let before = shop.events
      return try expect(orders.announce(event: "order"), "announced") ?? expect(shop.events, before + 1)
    }
    await check("cancelling-ends-the-wait") {
      let call = Task { try await orders.never() }
      await settle(0.1)
      call.cancel()
      do { return "answered \(try await call.value)" } catch { return error is CancellationError ? nil : "\(error)" }
    }
    await check("value") { expect(try orders.cartCount.current, 3) }
    await check("host-value-reaches-react") {
      let before = try orders.renders()
      shop.session.set(Session(userId: "u-2", signedIn: true))
      await settle()
      return expect(try orders.renders(), before + 1)
    }
    await check("speed") {
      let start = Date()
      for _ in 0..<1000 { _ = try orders.whoAnswers() }
      report(check: "app.timing", passed: true, detail: String(format: "1000 sync calls %.1f ms", Date().timeIntervalSince(start) * 1000))
      return nil
    }
    await check("framework-blocks-on-main-meanwhile") { expect(try orders.hopToMain(), "hopped") }

    host.show("B")
    await ready("B")
    await settle()
    await check("visible-screen-answers") { expect(try orders.whoAnswers(), "screen:B") }
    guard let first = host.surface(of: "A") else { return report(check: "app.first-surface", passed: false, detail: "screen A has no surface") }
    let covered = Contracts.consume(Orders.self, surface: first)
    await check("named-surface") { expect(try covered.whoAnswers(), "screen:A") }
    let before = try? covered.renders()
    await check("covered-screen-does-not-render") {
      for name in ["u-3", "u-4", "u-5"] { shop.session.set(Session(userId: name, signedIn: true)); await settle(0.1) }
      return expect(try covered.renders(), before)
    }
    host.back()
    await settle()
    await check("shown-again-it-renders-once") { expect(try covered.renders(), before.map { $0 + 1 }) }
    await check("back-to-the-first-screen") { expect(try orders.whoAnswers(), "screen:A") }
    host.showNativeScreen()
    await settle()
    await check("module-answers-when-no-screen-is-visible") { expect(try orders.whoAnswers(), "module") }
    host.back()
    await settle()

    shop.session.set(Session(userId: "u-1", signedIn: false))
    let pending = Task { try await orders.never() }
    try? orders.askSlow()
    await settle(0.2)
    await check("reload-fails-the-call-in-flight") {
      host.reload()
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
