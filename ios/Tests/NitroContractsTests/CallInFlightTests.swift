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

  /// Main's queue holds the call and then the end of the runtime: React must not be asked after the caller was told.
  func test_aCallThatHadNotStarted_whenItsRuntimeEnds_neverReachesReact() async throws {
    let env = Env()
    let gate = PromiseGate()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: gate.functions(), scope: nil, enabled: true)
    let call = Task { @MainActor in await reasonOf { _ = try await env.any.fetch() } }
    DispatchQueue.main.async { MainActor.assumeIsolated { env.lifecycle.fireEnd() } }
    let reason = await call.value
    XCTAssertEqual(reason, .runtimeGone)
    try await Task.sleep(nanoseconds: 20_000_000)
    XCTAssertEqual(gate.calls, 0)
    gate.settle(1)
  }

  // MARK: Cancellation

  private func assertCancelled(_ call: Task<Int, any Error>, file: StaticString = #filePath, line: UInt = #line) async {
    let result = await call.result
    XCTAssertThrowsError(try result.get(), file: file, line: line) { XCTAssertTrue($0 is CancellationError, "\($0)", file: file, line: line) }
  }

  /// A screen that goes away stops waiting for React, whatever React does later.
  func test_cancellingTheCaller_endsItsWait_andTheLateAnswerIsDropped() async throws {
    let env = Env()
    let gate = PromiseGate()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: gate.functions(), scope: nil, enabled: true)
    let call = Task { @MainActor in try await env.any.fetch() }
    try await waitUntil { gate.calls == 1 }
    call.cancel()
    await assertCancelled(call)
    XCTAssertEqual(env.runtime.pendingReactCallCount, 0)
    gate.settle(1)
  }

  func test_aCallCancelledBeforeItStarts_neverReachesReact() async throws {
    let env = Env()
    let gate = PromiseGate()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: gate.functions(), scope: nil, enabled: true)
    let call = Task { @MainActor in try await env.any.fetch() }
    call.cancel()
    await assertCancelled(call)
    XCTAssertEqual(gate.calls, 0)
  }

  func test_cancellingTheCaller_cancelsTheHostProvidersOwnWork() async throws {
    let env = Env()
    let host = SlowGreeter()
    Contracts.provide(Greeter.self, host)
    let call = Task { @MainActor in try await env.any.fetch() }
    try await waitUntil { host.isWorking }
    call.cancel()
    await assertCancelled(call)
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

@MainActor
final class SlowGreeter: GreeterProvider {
  let count = ProvidedValue<Double>(0)
  private(set) var isWorking = false

  func greet(name: String) -> String { "" }
  func ping() {}
  func fetch() async throws -> Int {
    isWorking = true
    try await Task.sleep(nanoseconds: 10_000_000_000)
    return 1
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
