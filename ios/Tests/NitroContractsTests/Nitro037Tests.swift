import XCTest
@_spi(Generated) @testable import NitroContracts

/// What only the adapters for Nitro 0.37 call: failures as text, and values whose changes JavaScript announces.
@MainActor
final class Nitro037Tests: XCTestCase {
  private var env: Env!

  override func setUp() async throws { env = Env() }

  private func answer(_ value: String?, _ error: String?) throws -> String {
    try ContractCore.callJS(nil, Greeter.self, member: "greet") { try ContractCore.unwrap(value, error: error) }
  }

  func test_anAnswer_isTheValue_orTheFailureJavaScriptHandedOver() throws {
    XCTAssertEqual(try answer("hola", nil), "hola")
    XCTAssertReason(try answer(nil, "sold out"), .providerFailed(message: "sold out"))
    let marked = Wire.message(for: ContractError(contract: "Greeter", member: "greet", reason: .noProvider))
    XCTAssertReason(try answer(nil, marked), .noProvider)
    XCTAssertReason(try answer(nil, nil), .providerFailed(message: "It answered without a value."))
  }

  func test_aCallWithoutAnAnswer_throwsTheFailure() throws {
    try ContractCore.sendToJS(nil, Greeter.self, member: "ping") { try ContractCore.check(nil) }
    XCTAssertReason(try ContractCore.sendToJS(nil, Greeter.self, member: "ping") { try ContractCore.check("no") }, .providerFailed(message: "no"))
  }

  func test_anAnnouncedChange_isReadAndDelivered_untilTheProviderLeaves() throws {
    let changes = ValueChanges()
    let value = FakeJSValue(1)
    var functions = reactFunctions("A")
    functions = GreeterFunctions(
      greet: functions.greet, fetch: functions.fetch, ping: functions.ping,
      count: ContractCore.jsValue(nil, Greeter.self, member: "count", changes: changes) { value.value })
    let provision = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: nil, enabled: true)
    var seen: [Double] = []
    let subscription = env.any.count.addListener { seen.append($0) }
    XCTAssertEqual(try env.any.count.current, 1)

    value.value = 2
    changes.changed("count")
    changes.changed("count")
    changes.changed("another")
    XCTAssertEqual(seen, [2])

    provision.withdraw()
    value.value = 3
    changes.changed("count")
    XCTAssertEqual(seen, [2])
    subscription.remove()
  }
}
