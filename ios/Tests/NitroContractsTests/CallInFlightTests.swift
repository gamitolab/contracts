import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// A host call awaiting a React Promise member when the runtime goes away.
@MainActor
final class CallInFlightTests: XCTestCase {
  func test_K2_willDestroy_failsAPendingReactPromiseCall_withRuntimeGone() async throws {
    let env = Env()
    let gate = PromiseGate()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: gate.functions(), scope: nil, enabled: true)
    let outcome = Outcome()
    let call = Task { @MainActor in outcome.reason = await reasonOf { _ = try await env.any.fetch() }; outcome.done = true }
    try await waitUntil { gate.calls == 1 }
    env.lifecycle.fireEnd()
    try? await waitUntil(seconds: 1) { outcome.done }
    XCTAssertTrue(outcome.done, "the host's await never returned after will-destroy")
    XCTAssertEqual(outcome.reason, .runtimeGone)
    // JavaScript settling afterwards changes nothing and resumes nobody twice.
    gate.settle(7)
    await call.value
    XCTAssertEqual(outcome.reason, .runtimeGone)
  }

  func test_K2_aReactPromiseSettledBeforeWillDestroy_keepsItsValue_andAHostCallIsNotTracked() async throws {
    let env = Env()
    let gate = PromiseGate()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: gate.functions(), scope: nil, enabled: true)
    let outcome = Outcome()
    let call = Task { @MainActor in
      do { outcome.value = try await env.any.fetch() } catch { outcome.reason = (error as? ContractError)?.reason }
      outcome.done = true
    }
    try await waitUntil { gate.calls == 1 }
    gate.settle(5)
    await call.value
    env.lifecycle.fireEnd()
    XCTAssertEqual(outcome.value, 5)
    XCTAssertNil(outcome.reason)
    XCTAssertEqual(env.runtime.pendingReactCallCount, 0)
    // A host line's Promise call is not a React call: it answers whatever happens to React lines.
    env.host("h")
    let host = try await env.any.fetch()
    XCTAssertEqual(host, 1)
  }
}

// MARK: - Helpers

@MainActor
final class Outcome {
  var done = false
  var reason: ContractError.Reason?
  var value: Int?
}

/// A React `fetch` that settles only when the test says so.
@MainActor
final class PromiseGate {
  private(set) var calls = 0
  private var continuation: CheckedContinuation<Int, any Error>?

  func wait() async throws -> Int {
    calls += 1
    return try await withCheckedThrowingContinuation { continuation = $0 }
  }

  func settle(_ value: Int) {
    continuation?.resume(returning: value)
    continuation = nil
  }

  func functions() -> GreeterFunctions {
    GreeterFunctions(
      greet: { _ in "react:gate" },
      fetch: { try await self.wait() },
      ping: {},
      count: FakeJSValue(0).source()
    )
  }
}

struct WaitTimedOut: Error {}

/// Polls `condition` on the main actor every 10 ms until it holds or `seconds` pass.
@MainActor
func waitUntil(seconds: Double = 2, _ condition: @MainActor () -> Bool) async throws {
  let deadline = Date().addingTimeInterval(seconds)
  while !condition() {
    if Date() > deadline { throw WaitTimedOut() }
    try await Task.sleep(nanoseconds: 10_000_000)
  }
}
