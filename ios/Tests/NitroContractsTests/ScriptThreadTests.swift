import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// JavaScript on its own thread (React Native): a real second thread stands in for it, and `wake` posts to that
/// thread's queue as Nitro's callbacks do.
@MainActor
final class ScriptThreadTests: XCTestCase {
  private var env: Env!
  private var js: FakeScript!

  // Not `async`: main has to be free to run what the script thread posts to it.
  nonisolated override func setUp() {
    let test = UncheckedBox(self)
    MainActor.assumeIsolated { test.value.start() }
  }

  nonisolated override func tearDown() {
    let test = UncheckedBox(self)
    MainActor.assumeIsolated { test.value.js.stop() }
    JSRuntime.disconnectForTests()
  }

  private func start() {
    env = Env()
    js = FakeScript()
    try! js.run { [js] in js!.connect() }
  }

  // MARK: React → host

  func test_sync_fromScript_runsTheHostOnMain_andReturnsItsAnswer() throws {
    env.host("app")
    let greeter = env.any
    let (answer, ranOnScript) = try js.run {
      (try ContractCore.fromJS(Greeter.self, member: "greet") { try greeter.greet(name: "x") }, Thread.isMainThread)
    }
    XCTAssertEqual(answer, "host:app")
    XCTAssertFalse(ranOnScript)
    XCTAssertEqual(env.log, ["host:app:greet"])
  }

  func test_sync_fromScript_failsWithTheTypedError() throws {
    let greeter = env.any
    XCTAssertReason(try js.run { try ContractCore.fromJS(Greeter.self, member: "greet") { try greeter.greet(name: "x") } }, .noProvider)
  }

  func test_void_fromScript_returnsAtOnce_andKeepsOrderWithLaterSyncCalls() throws {
    env.host("app")
    let greeter = env.any
    let returned = DispatchSemaphore(value: 0)
    js.async { try? ContractCore.sendFromJS(Greeter.self, member: "ping") { try greeter.ping() }; returned.signal() }
    // Main serves nothing here: the call returned without waiting for it.
    XCTAssertEqual(returned.wait(timeout: .now() + 5), .success)
    XCTAssertEqual(env.log, [])
    _ = try js.run { try ContractCore.fromJS(Greeter.self, member: "greet") { try greeter.greet(name: "x") } }
    XCTAssertEqual(env.log, ["host:app:ping", "host:app:greet"])
  }

  func test_entry_fromAThreadThatIsNotJavaScripts_throwsWrongThread() async {
    let reason = await Task.detached { () -> ContractError.Reason? in
      do { try ContractCore.fromJS(Greeter.self, member: "greet") {}; return nil } catch { return (error as? ContractError)?.reason }
    }.value
    XCTAssertEqual(reason, .wrongThread)
  }

  // MARK: Host → React

  func test_sync_fromHost_runsTheReactProviderOnTheScriptThread() throws {
    try provide("r")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:r")
    XCTAssertEqual(js.log, ["script:r:greet"])
  }

  func test_void_fromHost_returnsAtOnce_andKeepsOrderWithLaterSyncCalls() throws {
    try provide("r")
    let gate = js.block()
    try env.any.ping()
    XCTAssertEqual(js.log, [])
    gate.signal()
    _ = try env.any.greet(name: "x")
    XCTAssertEqual(js.log, ["script:r:ping", "script:r:greet"])
  }

  func test_reactFailure_reachesTheHostTyped() throws {
    try provide("r", failWith: "boom")
    XCTAssertReason(try env.any.greet(name: "x"), .providerFailed(message: "boom"))
  }

  // MARK: Nested calls, one thread waiting for the other

  func test_nested_hostToReactToHost_answers() throws {
    env.host("app")
    env.activity.set("s", active: false)
    let greeter = env.any
    try provide("r", scope: "s", onGreet: {
      try ContractCore.fromJS(Greeter.self, member: "greet") { try greeter.greet(name: "inner") }
    })
    XCTAssertEqual(try env.named("s").greet(name: "outer"), "host:app")
  }

  func test_nested_reactToHostToReact_answers() throws {
    try provide("r", scope: "s")
    let named = env.named("s")
    let answer = try js.run { try ContractCore.fromJS(Greeter.self, member: "greet") { try named.greet(name: "x") } }
    XCTAssertEqual(answer, "react:r")
  }

  func test_crossing_callsStartedAtTheSameTimeFromBothSides_bothAnswer() throws {
    env.host("app")
    env.activity.set("s", active: false)
    try provide("r", scope: "s")
    let any = env.any, named = env.named("s")
    for _ in 0..<200 {
      let done = expectation(description: "script")
      js.async {
        let answer = try? ContractCore.fromJS(Greeter.self, member: "greet") { try any.greet(name: "x") }
        XCTAssertEqual(answer, "host:app")
        done.fulfill()
      }
      XCTAssertEqual(try named.greet(name: "x"), "react:r")
      wait(for: [done], timeout: 5)
    }
  }

  // MARK: Bounded waits

  func test_hostSync_timesOut_whenTheScriptThreadNeverTakesIt_andNeverRunsLater() throws {
    try provide("r")
    JSRuntime.hostPatience = 0.05
    defer { JSRuntime.hostPatience = JSRuntime.defaultHostPatience }
    let gate = js.block()
    XCTAssertReason(try env.any.greet(name: "x"), .timedOut)
    gate.signal()
    try js.run {}
    XCTAssertEqual(js.log, [], "a call that timed out before it started must not run")
  }

  func test_scriptSync_timesOut_whenMainNeverTakesIt() throws {
    env.host("app")
    JSRuntime.scriptPatience = 0.05
    defer { JSRuntime.scriptPatience = JSRuntime.defaultScriptPatience }
    let greeter = env.any
    let failed = DispatchSemaphore(value: 0)
    let box = Box<ContractError.Reason?>(nil)
    js.async {
      do { _ = try ContractCore.fromJS(Greeter.self, member: "greet") { try greeter.greet(name: "x") } } catch { box.value = (error as? ContractError)?.reason }
      failed.signal()
    }
    // Main is busy outside the library, so it serves nothing.
    XCTAssertEqual(failed.wait(timeout: .now() + 5), .success)
    XCTAssertEqual(box.value, .timedOut)
    RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    XCTAssertEqual(env.log, [])
  }

  // MARK: The runtime goes away

  func test_close_failsTheHostCallThatIsWaiting() throws {
    try provide("r")
    let gate = js.block()
    let thread = JSRuntime.current!
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.05) { thread.end() }
    XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
    gate.signal()
  }

  func test_reconnect_closesTheThreadBefore_andStaleHandlesDoNothing() throws {
    let provision = try provide("old")
    let old = JSRuntime.current!
    try js.run { [js] in js!.connect() }
    XCTAssertTrue(old.isClosed)
    XCTAssertNotEqual(old.generation, JSRuntime.current!.generation)
    pump()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    try js.run { try ContractCore.withdraw(provision) }
    try provide("new")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:new")
  }

  // MARK: Provide

  func test_provide_mismatch_throwsAtOnce_andLaterConsumersSeeIt() throws {
    let expected = ContractError.Reason.contractMismatch(bundleHash: "other", binaryHash: Greeter.hash)
    XCTAssertReason(try js.run { [js] in
      try ContractCore.provideFromJS(Greeter.self, bundleHash: "other", functions: js!.functions("r"), scope: nil, enabled: true)
    }, expected)
    XCTAssertReason(try env.any.greet(name: "x"), expected)
  }

  func test_provision_fromScript_enablesAndWithdraws_inOrder() throws {
    let provision = try provide("r")
    try js.run { try ContractCore.setEnabled(provision, false) }
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    try js.run { try ContractCore.setEnabled(provision, true) }
    XCTAssertEqual(try env.any.greet(name: "x"), "react:r")
    try js.run { try ContractCore.withdraw(provision) }
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
  }

  // MARK: Values

  func test_hostValue_firstReadWaitsForMain_laterReadsDoNot() throws {
    let (_, host) = env.host("app", count: 1)
    let count = env.any.count
    XCTAssertEqual(try js.run { try ContractCore.readFromJS(count) }, 1)
    host.count.set(2)
    // Main is inside this test and serves nothing: only the mirror can answer.
    let read = Box<Double?>(nil)
    let done = DispatchSemaphore(value: 0)
    js.async { read.value = try? ContractCore.readFromJS(count); done.signal() }
    XCTAssertEqual(done.wait(timeout: .now() + 5), .success)
    XCTAssertEqual(read.value, 2)
  }

  func test_hostValue_mirrorFollowsTheProvider_evenToAnEqualValue() throws {
    let (first, _) = env.host("a", count: 1)
    let count = env.any.count
    XCTAssertEqual(try js.run { try ContractCore.readFromJS(count) }, 1)
    first.withdraw()
    XCTAssertReason(try js.run { try ContractCore.readFromJS(count) }, .noProvider)
    env.host("b", count: 1)
    XCTAssertEqual(try js.run { try ContractCore.readFromJS(count) }, 1)
  }

  func test_hostValue_listener_hearsEveryChangeAfterItRegistered() throws {
    let (_, host) = env.host("app", count: 1)
    let count = env.any.count
    let heard = Box<[Double]>([])
    let subscription = try js.run { try ContractCore.listenFromJS(count) { heard.value.append($0) } }
    host.count.set(2)
    host.count.set(2)
    host.count.set(3)
    XCTAssertEqual(heard.value, [2, 3])
    try js.run { subscription.remove() }
    host.count.set(4)
    XCTAssertEqual(heard.value, [2, 3])
  }

  func test_reactValue_isStartedByScript_soTheHostNeverWaits() throws {
    let value = FakeJSValue(7)
    try provide("r", value: value)
    let gate = js.block()
    XCTAssertEqual(try env.any.count.current, 7)
    gate.signal()
    XCTAssertEqual(value.reads, 1)
    XCTAssertEqual(value.subscribes, 1)
  }

  func test_reactValue_changesReachTheHostListener() throws {
    let value = FakeJSValue(7)
    try provide("r", value: value)
    var heard: [Double] = []
    let subscription = env.any.count.addListener { heard.append($0) }
    try js.run { value.push(8) }
    pump()
    XCTAssertEqual(heard, [8])
    XCTAssertEqual(try env.any.count.current, 8)
    subscription.remove()
  }

  // MARK: Helpers

  /// Lets main run what was posted to it.
  private func pump() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }

  @discardableResult
  private func provide(
    _ label: String, scope: String? = nil, value: FakeJSValue = FakeJSValue(0), failWith: String? = nil,
    onGreet: (@Sendable () throws -> String)? = nil
  ) throws -> Provision {
    try js.run { [js] in
      try ContractCore.provideFromJS(
        Greeter.self, bundleHash: Greeter.hash,
        functions: js!.functions(label, value: value, failWith: failWith, onGreet: onGreet), scope: scope, enabled: true)
    }
  }
}

final class Box<T>: @unchecked Sendable {
  var value: T
  init(_ value: T) { self.value = value }
}

/// The thread JavaScript would run on, with its own queue.
final class FakeScript: @unchecked Sendable {
  private let lock = NSCondition()
  private var queue: [() -> Void] = []
  private var stopped = false
  private(set) var log: [String] = []

  init() {
    let thread = Thread { [self] in loop() }
    thread.name = "fake.js"
    thread.start()
  }

  private func loop() {
    while true {
      lock.lock()
      while queue.isEmpty && !stopped { lock.wait() }
      if stopped { lock.unlock(); return }
      let next = queue.removeFirst()
      lock.unlock()
      next()
    }
  }

  func stop() { lock.lock(); stopped = true; lock.broadcast(); lock.unlock() }

  func async(_ body: @escaping @Sendable () -> Void) { lock.lock(); queue.append(body); lock.broadcast(); lock.unlock() }

  /// Runs `body` on the script thread and returns its result; main keeps running what is posted to it meanwhile.
  @MainActor
  @discardableResult
  func run<R>(_ body: @escaping @Sendable () throws -> R) throws -> R {
    let result = Box<Result<R, any Error>?>(nil)
    async {
      let value = Result { try body() }
      DispatchQueue.main.async { result.value = value }
    }
    while result.value == nil { RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.001)) }
    return try result.value!.get()
  }

  /// Keeps the script thread busy until the returned semaphore is signalled.
  func block() -> DispatchSemaphore {
    let gate = DispatchSemaphore(value: 0), entered = DispatchSemaphore(value: 0)
    async { entered.signal(); gate.wait() }
    entered.wait()
    return gate
  }

  /// What the generated `connect` static does with JavaScript's `drain` function.
  func connect() {
    ContractCore.connect(wake: { [self] in async { ContractCore.drain() } })
  }

  /// The closures the generated adapter builds on the script thread.
  func functions(
    _ label: String, value: FakeJSValue = FakeJSValue(0), failWith: String? = nil, onGreet: (@Sendable () throws -> String)? = nil
  ) -> GreeterFunctions {
    let line = ContractCore.scriptThread()
    let write: @Sendable (String) -> Void = { [self] member in
      XCTAssertFalse(Thread.isMainThread, "a React provider ran on main")
      log.append("script:\(label):\(member)")
    }
    return GreeterFunctions(
      greet: { _ in
        try ContractCore.callJS(line, Greeter.self, member: "greet") {
          write("greet")
          if let failWith { throw FakeNitroError(description: failWith) }
          return try onGreet?() ?? "react:\(label)"
        }
      },
      fetch: { 2 },
      ping: { try ContractCore.sendToJS(line, Greeter.self, member: "ping") { write("ping") } },
      count: ContractCore.jsValue(line, Greeter.self, member: "count",
        read: { value.reads += 1; return value.value },
        subscribe: { onChange in
          value.subscribes += 1
          let id = value.subscribes
          value.listeners[id] = onChange
          return { value.listeners[id] = nil }
        })
    )
  }
}
