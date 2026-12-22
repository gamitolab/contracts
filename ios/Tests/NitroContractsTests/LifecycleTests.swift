import XCTest
@_spi(Generated) @testable import NitroContracts

/// Runtime lifecycle and the thread rule.
@MainActor
final class LifecycleTests: XCTestCase {
  func test_willDestroy_dropsAllReactLines_keepsHostLines() throws {
    let env = Env()
    env.host("h")
    try env.react("s1", scope: "S1")
    try env.react("module", scope: nil)
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: "S2", enabled: true)
    XCTAssertEqual(env.runtime.lines.count, 4)
    env.lifecycle.fireEnd()
    XCTAssertEqual(env.runtime.lines.count, 1)
    XCTAssertFalse(env.runtime.lines[0].isReact)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
  }

  func test_start_endsTheRuntimeBefore_withoutCallingIt() async throws {
    let env = Env()
    let value = FakeJSValue(1)
    try env.react("old", scope: nil, value: value)
    XCTAssertEqual(try env.any.count.current, 1)
    env.lifecycle.fireStart()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    let promise = await reasonOf { _ = try await env.any.fetch() }
    XCTAssertEqual(promise, .noProvider)
    XCTAssertEqual(value.removes, 0)
    XCTAssertEqual(env.log, [])
  }

  /// Nitro UI does not say that its runtime ends, and while an app is developed the next one comes when its bundle does.
  func test_aRuntimeOnMain_thatEndedAndNobodyTold_isNoticedByTheFirstCallThatFails() async throws {
    let destroyed = FakeNitroError(description: "Cannot call Callback<void()> - the underlying `Dispatcher` has already been destroyed!")
    let dropped = FakeNitroError(description: "Timeouted! Promise<void> was destroyed in native.")
    let functions = GreeterFunctions(
      greet: { _ in
        CallLog.shared.entries.append("asked")
        return try ContractCore.callJS(nil, Greeter.self, member: "greet") { throw destroyed }
      },
      fetch: { try await ContractCore.awaitJS(nil, Greeter.self, member: "fetch") { $0.reject(dropped) } },
      ping: {},
      count: FakeJSValue(0).source()
    )
    for isPromiseFirst in [true, false] {
      let env = Env()
      var isGone = false
      ContractCore.connect(wake: {}, ping: { if isGone { throw destroyed } })
      _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: nil, enabled: true)
      // It still lives, so its provider failed.
      XCTAssertReason(try env.any.greet(name: "x"), .providerFailed(message: destroyed.description))
      let alive = await reasonOf { _ = try await env.any.fetch() }
      XCTAssertEqual(alive, .providerFailed(message: "React dropped the promise without an answer."))
      isGone = true
      if isPromiseFirst {
        let reason = await reasonOf { _ = try await env.any.fetch() }
        XCTAssertEqual(reason, .runtimeGone)
      } else {
        XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
      }
      let asked = env.log.count
      XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
      XCTAssertEqual(env.log.count, asked) // it is not asked again
      env.host("h")
      XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
    }
  }

  func test_surfaces_areToldToJavaScript_andAgainToTheNextRuntime() {
    let env = Env()
    var told: [String] = []
    env.activity.set("S1", active: false)
    ContractCore.connect(wake: {}, surfaceChanged: { id, active in told.append("\(id)=\(active)") })
    XCTAssertEqual(told, ["S1=false"])
    env.activity.set("S1", active: true)
    ContractIntegration.removeSurface("S1")
    XCTAssertEqual(told, ["S1=false", "S1=true", "S1=true"])
    env.lifecycle.fireEnd()
    env.activity.set("S1", active: false)
    XCTAssertEqual(told.count, 3)
  }

  func test_willDestroy_dropsJSListenersInRelays() throws {
    let env = Env()
    env.host("h", count: 1)
    let native = env.any.count.addListener { _ in }
    let js = env.any.count.addListenerFromAnyThread(owner: .js) { _ in }
    let relay = try XCTUnwrap(env.runtime.relayFor(RelayKey(contract: Greeter.name, member: "count", target: .anyProvider)))
    XCTAssertEqual(relay.listenerCount(.js), 1)
    env.lifecycle.fireEnd()
    XCTAssertEqual(relay.listenerCount(.js), 0)
    XCTAssertEqual(relay.listenerCount(.native), 1)
    _ = (native, js)
  }

  func test_willDestroy_stopsReactValuesWithoutCallingJS() throws {
    let env = Env()
    let jsValue = FakeJSValue(1)
    try env.react("r", scope: nil, value: jsValue)
    XCTAssertEqual(try env.any.count.current, 1)
    env.lifecycle.fireEnd()
    XCTAssertEqual(jsValue.removes, 0)
    XCTAssertTrue(env.runtime.lines.isEmpty)
  }

  func test_willDestroy_laterCalls_failRuntimeGone() throws {
    let env = Env()
    try env.react("r", scope: "S1")
    env.activity.set("S1", active: true)
    env.lifecycle.fireEnd()
    XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .runtimeGone)
    XCTAssertReason(try env.named("S2").greet(name: "x"), .notProvidedHere(id: "S2"))
    env.lifecycle.fireStart()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    XCTAssertEqual(env.log, [])
  }

  func test_runtimeReady_hostRegistrationSurvives_newReactLineAnswers() throws {
    let env = Env()
    env.host("h")
    try env.react("r1", scope: "S1")
    env.activity.set("S1", active: true)
    env.lifecycle.fireEnd()
    env.lifecycle.fireStart()
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
    try env.react("r2", scope: "S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:r2")
  }

  // MARK: Threads

  func test_syncReactCall_offMain_throwsWrongThread_beforeJS() async throws {
    let env = Env()
    try env.react("r", scope: nil)
    env.host("h")
    let done = expectation(description: "background call returned")
    let outcome = UncheckedBox(ResultBox())
    Thread.detachNewThread {
      do {
        _ = try ContractCall.sync(Greeter.self, member: "greet", .anyProvider,
          host: { $0.greet(name: "x") },
          js: { try $0.greet("x") })
        outcome.value.text = "returned"
      } catch let error as ContractError {
        outcome.value.reason = error.reason
      } catch {
        outcome.value.text = "\(error)"
      }
      done.fulfill()
    }
    await fulfillment(of: [done], timeout: 5)
    XCTAssertEqual(outcome.value.reason, .wrongThread)
    XCTAssertNil(outcome.value.text)
    XCTAssertEqual(env.log, [])
  }

  func test_voidCall_offMain_hopsToMain() async throws {
    let env = Env()
    try env.react("r", scope: nil)
    let returned = expectation(description: "returned on the background thread")
    let ran = expectation(description: "provider ran on main")
    Thread.detachNewThread {
      try? ContractCall.void(Greeter.self, member: "ping", .anyProvider,
        host: { $0.ping() },
        js: { f in
          XCTAssertTrue(Thread.isMainThread)
          try f.ping()
          ran.fulfill()
        })
      returned.fulfill()
    }
    await fulfillment(of: [returned, ran], timeout: 5, enforceOrder: true)
    XCTAssertEqual(env.log, ["react:r:ping"])
  }

  /// JavaScript that lives on main (Nitro UI) runs only there, whatever thread the task of the caller is on.
  func test_awaitJS_callsReactOnMain_whenJavaScriptLivesThere() async throws {
    _ = Env()
    let places = UncheckedBox(ResultBox())
    let value = try await ContractCore.awaitJS(ContractCore.scriptThread(), Greeter.self, member: "fetch") { (answer: JSAnswer<Int>) in
      places.value.text = Thread.isMainThread ? "main" : "another thread"
      answer.resolve { 5 }
    }
    XCTAssertEqual(value, 5)
    XCTAssertEqual(places.value.text, "main")
  }

  func test_valueCurrent_offMain_throwsWrongThread() async throws {
    let env = Env()
    env.host("h", count: 1)
    let value = UncheckedBox(env.any.count)
    let done = expectation(description: "background read returned")
    let outcome = UncheckedBox(ResultBox())
    Thread.detachNewThread {
      do { _ = try value.value.currentFromAnyThread() } catch let error as ContractError { outcome.value.reason = error.reason } catch {}
      done.fulfill()
    }
    await fulfillment(of: [done], timeout: 5)
    XCTAssertEqual(outcome.value.reason, .wrongThread)
  }
}

extension LifecycleTests {
  func test_valueCurrent_fromDetachedTask_awaitsMain() async throws {
    let env = Env()
    env.host("h", count: 4)
    let value = env.any.count
    let read = try await Task.detached { try await value.current }.value
    XCTAssertEqual(read, 4)
  }
}

final class ResultBox: @unchecked Sendable {
  var reason: ContractError.Reason?
  var text: String?
}
