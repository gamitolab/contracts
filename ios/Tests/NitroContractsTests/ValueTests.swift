import XCTest
@_spi(Generated) @testable import NitroContracts

/// Provided and consumed values, relays across provider changes, React values.
@MainActor
final class ValueTests: XCTestCase {
  private func listen(_ value: ConsumedValue<Double>) -> (ValueSubscription, () -> [Double]) {
    var received: [Double] = []
    let subscription = value.addListener { received.append($0) }
    return (subscription, { received })
  }

  func test_relay_followsProviderChange_notifiesOnce() {
    let env = Env()
    env.host("h1", count: 1)
    let (_, received) = listen(env.any.count)
    env.host("h2", count: 2)
    XCTAssertEqual(received(), [2])
  }

  func test_relay_noNotificationWhenValueEqual() {
    let env = Env()
    env.host("h1", count: 1)
    let (_, received) = listen(env.any.count)
    env.host("h2", count: 1)
    XCTAssertEqual(received(), [])
  }

  func test_relay_followsActivityChange() throws {
    let env = Env()
    try env.react("s1", scope: "S1", value: FakeJSValue(1))
    env.activity.set("S1", active: true)
    let (_, received) = listen(env.any.count)
    try env.react("s2", scope: "S2", value: FakeJSValue(2))
    XCTAssertEqual(received(), [])
    env.activity.set("S2", active: true)
    XCTAssertEqual(received(), [2])
  }

  func test_relay_survivesNoProvider() throws {
    let env = Env()
    let (provision, _) = env.host("h1", count: 1)
    let value = env.any.count
    let (_, received) = listen(value)
    provision.withdraw()
    XCTAssertReason(try value.current, .noProvider)
    XCTAssertEqual(received(), [])
    env.host("h2", count: 3)
    XCTAssertEqual(received(), [3])
    XCTAssertEqual(try value.current, 3)
  }

  func test_relay_droppedWhenLastListenerRemoved() throws {
    let env = Env()
    let (_, provider) = env.host("h", count: 1)
    let (first, _) = listen(env.any.count)
    let (second, _) = listen(env.any.count)
    XCTAssertEqual(provider.count.observerCount, 1)
    first.remove()
    XCTAssertEqual(provider.count.observerCount, 1)
    second.remove()
    XCTAssertEqual(provider.count.observerCount, 0)
    XCTAssertEqual(env.runtime.relayCount, 0)

    let js = FakeJSValue(5)
    try env.react("r", scope: "S1", value: js)
    let (third, _) = listen(env.named("S1").count)
    XCTAssertEqual(env.runtime.relayCount, 1)
    third.remove()
    XCTAssertEqual(env.runtime.relayCount, 0)
    js.push(6)  // the relay no longer hears it
    XCTAssertEqual(try env.named("S1").count.current, 6)
  }

  func test_providedValue_notifiesListenersOnMain() {
    let env = Env()
    let (_, provider) = env.host("h", count: 1)
    var calls: [(Double, Bool)] = []
    let a = env.any.count.addListener { calls.append(($0, Thread.isMainThread)) }
    let b = env.any.count.addListener { calls.append(($0, Thread.isMainThread)) }
    provider.count.set(2)
    XCTAssertEqual(calls.map(\.0), [2, 2])
    XCTAssertEqual(calls.map(\.1), [true, true])
    a.remove()
    b.remove()
  }

  func test_providedValue_setEqual_noNotification() {
    let env = Env()
    let (_, provider) = env.host("h", count: 1)
    let (_, received) = listen(env.any.count)
    provider.count.set(1)
    XCTAssertEqual(received(), [])
    provider.count.set(4)
    XCTAssertEqual(received(), [4])
  }

  func test_hostValue_currentReadsProvider() throws {
    let env = Env()
    let (_, provider) = env.host("h", count: 1)
    XCTAssertEqual(try env.any.count.current, 1)
    provider.count.set(7)
    XCTAssertEqual(try env.any.count.current, 7)
  }

  func test_reactValue_cachedAfterFirstRead_andNotified() throws {
    let env = Env()
    let js = FakeJSValue(1)
    try env.react("r", scope: nil, value: js)
    XCTAssertEqual(try env.any.count.current, 1)
    XCTAssertEqual(try env.any.count.current, 1)
    XCTAssertEqual(js.reads, 1)
    XCTAssertEqual(js.subscribes, 1)
    let (_, received) = listen(env.any.count)
    js.push(2)
    js.push(2)
    XCTAssertEqual(received(), [2])
    XCTAssertEqual(try env.any.count.current, 2)
    XCTAssertEqual(js.reads, 1)
    XCTAssertEqual(js.subscribes, 1)
  }

  func test_reactValue_withdraw_unsubscribesUpstream() throws {
    let env = Env()
    let js = FakeJSValue(1)
    let provision = try env.react("r", scope: nil, value: js)
    _ = try env.any.count.current
    XCTAssertEqual(js.removes, 0)
    provision.withdraw()
    XCTAssertEqual(js.removes, 1)
    XCTAssertEqual(js.listeners.count, 0)
  }

  func test_addListener_offMain_registersOnMain() async throws {
    let env = Env()
    let (_, provider) = env.host("h", count: 1)
    let value = env.any.count
    let registered = expectation(description: "registered from a background thread")
    let received = expectation(description: "notified on main")
    let box = UncheckedBox(value)
    Thread.detachNewThread {
      XCTAssertFalse(Thread.isMainThread)
      _ = box.value.addListenerFromAnyThread(owner: .native) { v in
        if v == 2, Thread.isMainThread { received.fulfill() }
      }
      registered.fulfill()
    }
    await fulfillment(of: [registered], timeout: 5)
    await Task.yield()
    try await Task.sleep(nanoseconds: 50_000_000)
    provider.count.set(2)
    await fulfillment(of: [received], timeout: 5)
  }

  func test_hostProvide_replacement_isAtomicForListeners() throws {
    let env = Env()
    try env.react("module", scope: nil, value: FakeJSValue(5))
    env.host("h1", count: 1)
    let (_, received) = listen(env.any.count)
    XCTAssertEqual(try env.any.count.current, 1)
    env.host("h2", count: 1)
    XCTAssertEqual(received(), [])
    env.host("h3", count: 2)
    XCTAssertEqual(received(), [2])
  }

  func test_optionalValue_nilTransitions() throws {
    _ = Env()
    let host = HostMaybe()
    Contracts.provide(Maybe.self, host)
    var received: [String?] = []
    let subscription = Contracts.consume(Maybe.self).note.addListener { received.append($0) }
    XCTAssertEqual(try Contracts.consume(Maybe.self).note.current, nil)
    host.note.set(nil)
    host.note.set("a")
    host.note.set("a")
    host.note.set(nil)
    host.note.set(nil)
    XCTAssertEqual(received, ["a", nil])
    subscription.remove()

    let js = FakeJSNote(nil)
    _ = try ContractCore.provideFromJS(Maybe.self, bundleHash: Maybe.hash, functions: MaybeFunctions(note: js.source()), scope: nil, enabled: true)
    var fromJS: [String?] = []
    let second = Contracts.consume(Maybe.self).note.addListener { fromJS.append($0) }
    XCTAssertEqual(try Contracts.consume(Maybe.self).note.current, nil)
    js.push(nil)
    js.push("b")
    js.push("b")
    js.push(nil)
    js.push(nil)
    XCTAssertEqual(fromJS, ["b", nil])
    second.remove()
  }

  /// A React value that cannot be read yet: its listeners hear it once it can.
  func test_reactValue_whoseFirstReadFailed_isTriedAgainWhenTheLinesChange() throws {
    let env = Env()
    let fails = Box(true)
    let source = ContractCore.jsValue(nil, Greeter.self, member: "count",
      read: { if fails.value { throw FakeNitroError(description: "not yet") }; return 5.0 },
      subscribe: { _ in {} })
    var heard: [Double] = []
    let subscription = env.any.count.addListener { heard.append($0) }
    let functions = GreeterFunctions(greet: { _ in "" }, fetch: { 0 }, ping: {}, count: source)
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: "s", enabled: true)
    XCTAssertEqual(heard, [])
    fails.value = false
    env.activity.set("s", active: true)
    XCTAssertEqual(heard, [5])
    subscription.remove()
  }

  /// A listener that changes the value again: nobody is left with the value in between.
  func test_providedValue_setAgainByAListener_everyListenerEndsWithTheLastValue() {
    let env = Env()
    let (_, provider) = env.host("h", count: 0)
    var last: [Int: Double] = [:]
    let subscriptions = (0..<4).map { i in
      env.any.count.addListener { value in
        last[i] = value
        if value > 10 { provider.count.set(10) }
      }
    }
    provider.count.set(11)
    XCTAssertEqual(last, [0: 10, 1: 10, 2: 10, 3: 10])
    subscriptions.forEach { $0.remove() }
  }

  func test_listener_removedByAnotherOne_hearsNothingAfterRemove() {
    let env = Env()
    let (_, provider) = env.host("h", count: 0)
    var subscriptions: [ValueSubscription] = [], removed: Set<Int> = [], late: [Int] = []
    subscriptions = (0..<4).map { i in
      env.any.count.addListener { _ in
        if removed.contains(i) { late.append(i) }
        for other in 0..<4 where other != i { subscriptions[other].remove(); removed.insert(other) }
      }
    }
    provider.count.set(1)
    XCTAssertEqual(late, [])
  }
}
