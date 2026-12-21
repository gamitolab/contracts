import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// A host provider's error is not parsed for the wire marker.
@MainActor
final class HostErrorTests: XCTestCase {
  func test_E1_aHostProviderErrorCarryingTheMarker_isProviderFailedWithItsWholeMessage() async throws {
    let env = Env()
    let marked = ContractError(contract: "Other", member: "elsewhere", reason: .noProvider).description
    let provider = FailingHostGreeter(message: "server said: \(marked)")
    _ = Contracts.provide(Greeter.self, provider)
    do {
      _ = try await env.any.fetch()
      XCTFail("expected a failure")
    } catch let error as ContractError {
      XCTAssertEqual(error.contract, Greeter.name)
      XCTAssertEqual(error.member, "fetch")
      XCTAssertEqual(error.reason, .providerFailed(message: "server said: \(marked)"))
    }
  }

  func test_E1_anErrorThatCrossedFromJS_isStillParsed() async throws {
    let env = Env()
    let marked = ContractError(contract: Greeter.name, member: "fetch", reason: .runtimeGone).description
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: reactFunctions("r", failWith: marked), scope: nil, enabled: true)
    let reason = await reasonOf { _ = try await env.any.fetch() }
    XCTAssertEqual(reason, .runtimeGone)
  }
}

// MARK: - Helpers

@MainActor
final class FailingHostGreeter: GreeterProvider {
  let message: String
  let count = ProvidedValue<Double>(0)
  init(message: String) { self.message = message }
  func greet(name: String) -> String { "host" }
  func fetch() async throws -> Int { throw FakeNitroError(description: message) }
  func ping() {}
}
