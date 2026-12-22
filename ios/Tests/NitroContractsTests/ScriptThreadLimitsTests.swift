import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// The limit of a wait, what a runtime that went away may still do, and JavaScript that React Native runs on main.
@MainActor
final class ScriptThreadLimitsTests: XCTestCase {
  private var env: Env!
  private var js: FakeScript!

  nonisolated override func setUp() {
    let test = UncheckedBox(self)
    MainActor.assumeIsolated {
      test.value.env = Env()
      let js = FakeScript()
      test.value.js = js
      try! js.run { js.connect() }
    }
  }

  nonisolated override func tearDown() {
    let test = UncheckedBox(self)
    MainActor.assumeIsolated { test.value.js.stop() }
    JSRuntime.disconnectForTests()
    JSRuntime.coordinator = nil
    JSRuntime.hostPatience = JSRuntime.defaultHostPatience
    JSRuntime.plainWait = JSRuntime.defaultPlainWait
  }

  private func provide(_ label: String, scope: String? = nil, onGreet: (@Sendable () throws -> String)? = nil) throws -> Provision {
    try js.run { [js] in
      try ContractCore.provideFromJS(
        Greeter.self, bundleHash: Greeter.hash, functions: js!.functions(label, onGreet: onGreet), scope: scope, enabled: true)
    }
  }

  /// React answers in the instant main goes from its own wait to React Native's: main must not sleep until the limit.
  func test_hostSync_answersAtOnce_whenReactAnswersAsThePlainWaitEnds() throws {
    JSRuntime.coordinator = FakeReactNative().coordinator
    JSRuntime.plainWait = 0.0002
    JSRuntime.hostPatience = 0.5
    let busy = Box<UInt64>(0)
    _ = try provide("r", onGreet: {
      let end = DispatchTime.now().uptimeNanoseconds + busy.value
      while DispatchTime.now().uptimeNanoseconds < end {}
      return "answered"
    })
    let greeter = env.any
    for i in 0..<6000 {
      busy.value = 150_000 + UInt64(i % 250) * 1000 // from 150 to 400 us, around the end of the plain wait
      let start = DispatchTime.now().uptimeNanoseconds
      XCTAssertEqual(try greeter.greet(name: "x"), "answered")
      let waited = Double(DispatchTime.now().uptimeNanoseconds - start) / 1e9
      if waited > 0.4 { return XCTFail("call \(i): React answered after \(busy.value / 1000) us and main waited \(waited) s") }
    }
  }

  func test_hostSync_timesOut_whileTheScriptThreadKeepsCallingMain() throws {
    env.host("app")
    env.activity.set("s", active: false)
    _ = try provide("r", scope: "s")
    let any = env.any, named = env.named("s")
    JSRuntime.hostPatience = 0.1
    let isOver = Flag()
    js.async {
      for _ in 0..<100 where !isOver.isRaised {
        try? ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() }
        Thread.sleep(forTimeInterval: 0.02)
      }
    }
    let start = Date()
    XCTAssertReason(try named.greet(name: "x"), .timedOut)
    XCTAssertLessThan(Date().timeIntervalSince(start), 0.5)
    isOver.raise()
    try js.run {}
  }

  /// The same without a pause: main always has something to serve, and stops at its limit all the same.
  func test_hostSync_timesOut_whileTheScriptThreadFloodsMain() throws {
    env.host("app")
    env.activity.set("s", active: false)
    _ = try provide("r", scope: "s")
    let any = env.any, named = env.named("s")
    JSRuntime.hostPatience = 0.1
    let isOver = Flag()
    js.async {
      let end = Date().addingTimeInterval(2)
      while !isOver.isRaised, Date() < end { try? ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() } }
    }
    let start = Date()
    XCTAssertReason(try named.greet(name: "x"), .timedOut)
    XCTAssertLessThan(Date().timeIntervalSince(start), 0.6)
    isOver.raise()
    try js.run {}
  }

  /// The time main spends in the host's own code is not time it waits for React.
  func test_hostSync_answers_whenTheHostCodeReactCallsTakesLongerThanTheLimit() throws {
    env.host("app")
    env.activity.set("s", active: false)
    JSRuntime.hostPatience = 0.1
    _ = try provide("r", scope: "s", onGreet: {
      try ContractCore.fromJS(Greeter.self, member: "greet") { Thread.sleep(forTimeInterval: 0.3); return "slow host" }
    })
    XCTAssertEqual(try env.named("s").greet(name: "x"), "slow host")
  }

  /// React sends a call whose host code outlasts the limit, and then asks the app something: it waits for main all that
  /// time, so the limit does not run.
  func test_hostSync_answers_whenReactOnlyWaitedForMain() throws {
    env.activity.set("s", active: false)
    JSRuntime.hostPatience = 0.1
    _ = try provide("r", scope: "s", onGreet: {
      try ContractCore.sendFromJS(Greeter.self, member: "ping") { Thread.sleep(forTimeInterval: 0.3) }
      return try ContractCore.fromJS(Greeter.self, member: "greet") { "the app's answer" }
    })
    XCTAssertEqual(try env.named("s").greet(name: "x"), "the app's answer")
  }

  // MARK: A runtime that ended

  func test_afterItsRuntimeEnded_aSyncCallFailsWithRuntimeGone_andACallWithoutAnAnswerStillReachesTheHost() throws {
    env.host("app")
    let any = env.any
    ContractIntegration.runtimeWillEnd()
    XCTAssertReason(try js.run { try ContractCore.fromJS(Greeter.self, member: "greet") { try any.greet(name: "x") } }, .runtimeGone)
    try js.run { try ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() } }
    XCTAssertEqual(env.log, ["host:app:ping"])
  }

  func test_afterItsRuntimeEnded_aListenerIsQuiet() throws {
    let (_, host) = env.host("app", count: 1)
    let count = env.any.count, heard = Box<[Double]>([])
    ContractIntegration.runtimeWillEnd()
    let listener = try js.run { try ContractCore.listenFromJS(count) { heard.value.append($0) } }
    host.count.set(2)
    try js.run { listener.remove() }
    XCTAssertEqual(heard.value, [])
  }

  /// React of the old runtime mounts one more screen after the next runtime said hello.
  func test_aProviderOfARuntimeThatEnded_comesTooLate() throws {
    let next = FakeScript()
    defer { next.stop() }
    try next.run {
      next.connect()
      _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: next.functions("new"), scope: nil, enabled: true)
    }
    _ = try provide("old")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:new")
    XCTAssertEqual(env.runtime.lines.count, 1)
  }

  /// Between `runtimeWillEnd()` and the next hello the old JavaScript can still mount a screen: the app's own provider
  /// goes on answering.
  func test_aProviderAfterItsRuntimeEnded_comesTooLate_beforeTheNextOneSaysHello() throws {
    env.host("app")
    ContractIntegration.runtimeWillEnd()
    _ = try provide("old")
    XCTAssertEqual(env.runtime.lines.count, 1)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:app")
  }

  /// React removes its providers when an old runtime closes its screens, maybe after the next one said hello.
  func test_theHandleOfARuntimeThatWentAway_doesNothing() throws {
    let provision = try provide("old")
    ContractIntegration.runtimeWillEnd()
    XCTAssertNoThrow(try js.run { try ContractCore.withdraw(provision) })
    let next = FakeScript()
    defer { next.stop() }
    try next.run { next.connect() }
    XCTAssertNoThrow(try js.run { try ContractCore.setEnabled(provision, false) })
    XCTAssertNoThrow(try js.run { try ContractCore.withdraw(provision) })
  }

  // MARK: A synchronous event of React Native: it runs JavaScript on main while the script thread waits

  private func inEvent<R>(_ body: () throws -> R) rethrows -> R {
    let parked = js.block()
    defer { parked.signal() }
    let start = Date()
    defer { XCTAssertLessThan(Date().timeIntervalSince(start), 1, "main waited for the thread that waits for it") }
    return try body()
  }

  /// The first use of a contract can be inside the event. The hello comes from main then, and JavaScript has a thread of
  /// its own all the same: React Native has announced it.
  func test_event_helloFromMain_leavesReactOnItsOwnThread() throws {
    env.host("app")
    let any = env.any, late = FakeScript()
    defer { late.stop() }
    let parked = late.block()
    JSRuntime.announceOwnThread()
    late.connect()
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: late.functions("r"), scope: "s", enabled: true)
    parked.signal()
    XCTAssertEqual(try env.named("s").greet(name: "x"), "react:r") // `functions` fails the test when it runs on main
    env.activity.set("s", active: false)
    XCTAssertEqual(try late.run { try ContractCore.fromJS(Greeter.self, member: "greet") { try any.greet(name: "x") } }, "host:app")
    // The announcement was for that hello only: the next runtime lives on main.
    env.lifecycle.fireStart()
    XCTAssertNil(ContractCore.scriptThread())
  }

  func test_event_aCallRunsAtOnce_afterWhatTheScriptThreadSentBefore() throws {
    env.host("app")
    let any = env.any, sent = DispatchSemaphore(value: 0)
    js.async { try? ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() }; sent.signal() }
    sent.wait()
    XCTAssertEqual(try inEvent { try ContractCore.fromJS(Greeter.self, member: "greet") { try any.greet(name: "x") } }, "host:app")
    XCTAssertEqual(env.log, ["host:app:ping", "host:app:greet"])
  }

  func test_event_aHostThatCallsReactBack_isAnsweredOnMain() throws {
    let named = env.named("s")
    _ = try js.run {
      let script = ContractCore.scriptThread()
      let functions = GreeterFunctions(
        greet: { _ in try ContractCore.callJS(script, Greeter.self, member: "greet") { Thread.isMainThread ? "on main" : "on its thread" } },
        fetch: { 0 }, ping: {}, count: FakeJSValue(0).source())
      return try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: "s", enabled: true)
    }
    XCTAssertEqual(try named.greet(name: "x"), "on its thread")
    XCTAssertEqual(try inEvent { try ContractCore.fromJS(Greeter.self, member: "greet") { try named.greet(name: "x") } }, "on main")
  }

  /// The script thread waits for the event, so React answers on main from the first call the event serves.
  func test_event_aCallSentBefore_canAskReactBack() throws {
    let any = env.any, named = env.named("s"), answers = Box<[String]>([]), sent = DispatchSemaphore(value: 0)
    env.activity.set("s", active: false)
    _ = try js.run {
      let script = ContractCore.scriptThread()
      let functions = GreeterFunctions(
        greet: { _ in try ContractCore.callJS(script, Greeter.self, member: "greet") { "react" } },
        fetch: { 0 }, ping: {}, count: FakeJSValue(0).source())
      return try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: "s", enabled: true)
    }
    Contracts.provide(Greeter.self, AskingGreeter { answers.value.append((try? named.greet(name: "x")) ?? "no answer") })
    js.async { try? ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() }; sent.signal() }
    sent.wait()
    _ = try inEvent { try ContractCore.fromJS(Greeter.self, member: "greet") { try any.greet(name: "x") } }
    XCTAssertEqual(answers.value, ["react"])
  }

  func test_event_aProviderWithAValue_doesNotWait_andAnswersLater() throws {
    try inEvent {
      _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: js.functions("r", value: FakeJSValue(7)), scope: nil, enabled: true)
    }
    XCTAssertEqual(try env.any.count.current, 7)
  }

  func test_event_aListenerIsRemovedLaterFromTheScriptThread() throws {
    let (_, host) = env.host("app", count: 1)
    let count = env.any.count, heard = Box<[Double]>([])
    let listener = try inEvent { try ContractCore.listenFromJS(count) { heard.value.append($0) } }
    host.count.set(2)
    try js.run { listener.remove() }
    host.count.set(3)
    XCTAssertEqual(heard.value, [2])
  }

  func test_aProviderFromASynchronousEvent_stillRunsOnTheScriptThread() throws {
    let parked = js.block()
    let functions = js.functions("r")
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: nil, enabled: true)
    parked.signal()
    XCTAssertEqual(try env.any.greet(name: "x"), "react:r") // `functions` fails the test when it runs on main
  }

  // MARK: A Promise of React

  /// Only JavaScript's thread may read a buffer of JavaScript, so React is called and its answer converted there.
  func test_awaitJS_callsReact_andConvertsItsAnswer_onTheScriptThread() throws {
    let js = self.js!, places = Box<[Bool]>([]), answered = expectation(description: "answered")
    let script = try js.run { ContractCore.scriptThread() }
    Task { @MainActor in
      let value = try? await ContractCore.awaitJS(script, Greeter.self, member: "fetch") { (answer: JSAnswer<Int>) in
        places.value.append(js.isCurrent)
        js.async { answer.resolve { places.value.append(js.isCurrent); return 5 } }
      }
      XCTAssertEqual(value, 5)
      answered.fulfill()
    }
    wait(for: [answered], timeout: 5)
    XCTAssertEqual(places.value, [true, true])
  }

  func test_awaitJS_cancelledBeforeJavaScriptTakesTheCall_neverReachesReact() throws {
    let asked = Box(0), ended = expectation(description: "the wait ended")
    let script = try js.run { ContractCore.scriptThread() }
    let gate = js.block()
    let call = Task { @MainActor in
      _ = try? await ContractCore.awaitJS(script, Greeter.self, member: "fetch") { (answer: JSAnswer<Int>) in
        asked.value += 1
        answer.resolve { 1 }
      }
      ended.fulfill()
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.02)) // the call is in JavaScript's queue, and JavaScript is busy
    call.cancel()
    wait(for: [ended], timeout: 5)
    gate.signal()
    try js.run {}
    XCTAssertEqual(asked.value, 0)
  }

  // MARK: Order

  /// What React sent before it answered has arrived when the host has the answer, as when JavaScript runs on main.
  func test_hostSync_returnsAfterWhatReactSentBeforeItsAnswer() throws {
    env.host("app")
    env.activity.set("s", active: false)
    let any = env.any, named = env.named("s"), value = FakeJSValue(0)
    _ = try js.run { [js] in
      try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: js!.functions("r", value: value, onGreet: {
        try ContractCore.sendFromJS(Greeter.self, member: "ping") { try any.ping() }
        value.push(value.value + 1)
        return "ok"
      }), scope: "s", enabled: true)
    }
    for i in 1...50 {
      _ = try named.greet(name: "x")
      XCTAssertEqual(env.log.count, i, "a call without an answer came after the answer that followed it")
      XCTAssertEqual(try named.count.current, Double(i))
    }
  }

  /// The same from the other side.
  func test_scriptSync_returnsAfterWhatTheHostSentBeforeItsAnswer() throws {
    _ = try provide("r", scope: "s")
    let named = env.named("s")
    let seen = try js.run { [js] in
      try (0..<50).map { _ in
        try ContractCore.fromJS(Greeter.self, member: "greet") { try named.ping() }
        return js!.log.count
      }
    }
    XCTAssertEqual(seen, Array(1...50))
  }
}

@MainActor
private final class AskingGreeter: GreeterProvider {
  let count = ProvidedValue<Double>(0)
  private let onPing: () -> Void
  init(onPing: @escaping () -> Void) { self.onPing = onPing }
  func greet(name: String) -> String { "host" }
  func fetch() async throws -> Int { 1 }
  func ping() { onPing() }
}
