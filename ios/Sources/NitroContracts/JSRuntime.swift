import Foundation

/// One JavaScript runtime and the thread it runs on.
///
/// The registry, the host's providers and the relays live on main. JavaScript that also runs on main (Nitro UI) calls
/// them directly. JavaScript with a thread of its own (React Native) crosses here, in one of two queues: what
/// JavaScript asks of main, and what main asks of JavaScript. The library learns which of the two it is from the
/// thread JavaScript says hello from.
///
/// A thread that waits for the other one serves the calls the other makes to it meanwhile. So a host call that React
/// answers by calling the host again works like a plain nested call, and two calls started at the same moment from
/// both sides cannot block each other. Main never waits without a limit: a call React has not answered in time fails
/// with `.timedOut`, and if React had not started it, it never runs.
package final class JSRuntime: @unchecked Sendable {
  // MARK: The connected runtime

  private static let registry = NSLock()
  private nonisolated(unsafe) static var connected: JSRuntime?
  private nonisolated(unsafe) static var lastGeneration: UInt64 = 0

  /// How long main waits for a React provider's sync answer, below the time after which a system reports the app as
  /// not responding.
  package static let defaultHostPatience: TimeInterval = 2
  /// How long JavaScript waits for main to take a sync call. Once main runs it, JavaScript waits for its end.
  package static let defaultScriptPatience: TimeInterval = 10
  nonisolated(unsafe) static var hostPatience = defaultHostPatience
  nonisolated(unsafe) static var scriptPatience = defaultScriptPatience

  /// The runtime that connected last and has not ended.
  package static var current: JSRuntime? { registry.withLock { connected } }

  /// JavaScript of a new runtime says hello from its thread. `wake` makes that thread call `drain`, later and in
  /// order; `tellJS` reports a surface to it. The runtime before it, if it is still open, ends.
  @discardableResult
  static func connect(wake: @escaping () -> Void, tellJS: ((String, Bool) -> Void)?) -> JSRuntime {
    let (runtime, previous) = registry.withLock {
      lastGeneration += 1
      let runtime = JSRuntime(generation: lastGeneration, wake: wake)
      let previous = connected
      connected = runtime
      return (runtime, previous)
    }
    previous?.close()
    let tellJS = UncheckedBox(tellJS)
    runtime.onMainInOrder { ContractRuntime.shared.runtimeStarted(runtime.generation, tellJS: tellJS.value) }
    return runtime
  }

  /// The runtime is going away: waits for it fail, nothing queued for it runs, and its lines leave the list.
  package func end() {
    Self.registry.withLock { if Self.connected === self { Self.connected = nil } }
    close()
    onMainInOrder { [generation] in ContractRuntime.shared.runtimeEnded(generation) }
  }

  /// At once on main, otherwise after everything this runtime asked of main before.
  private func onMainInOrder(_ body: @escaping @MainActor () -> Void) {
    if Thread.isMainThread { MainActor.assumeIsolated(body) } else { postToMain(body) }
  }

  static func disconnectForTests() {
    let previous = registry.withLock {
      defer { connected = nil }
      return connected
    }
    previous?.close()
  }

  /// Changes with each runtime; the generation of every line this runtime provides.
  package let generation: UInt64
  private let wake: () -> Void
  private let owner = Thread.current

  private init(generation: UInt64, wake: @escaping () -> Void) {
    self.generation = generation
    self.wake = wake
  }

  /// Whether the caller runs on this runtime's thread.
  package var isCurrent: Bool { Thread.current === owner }

  // MARK: Queues

  private final class Call {
    enum State { case waiting, running, done }
    var state = State.waiting
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
  }

  private enum Side { case main, script }

  private let monitor = NSCondition()
  private var forMain: [Call] = []
  private var forScript: [Call] = []
  private var closed = false

  var isClosed: Bool {
    monitor.lock()
    defer { monitor.unlock() }
    return closed
  }

  // MARK: Crossing

  /// Runs `body` on main and waits for its result. Called on the JavaScript thread.
  func onMain<R>(_ body: @escaping @MainActor () throws -> R) throws -> R {
    try cross(to: .main, patience: Self.scriptPatience, waitsForEnd: true) { try MainActor.assumeIsolated { UncheckedBox(try body()) }.value }
  }

  /// Runs `body` on main on a later turn, in order with the other calls of this thread.
  func postToMain(_ body: @escaping @MainActor () -> Void) {
    enqueue(Call { MainActor.assumeIsolated(body) }, for: .main)
  }

  /// Runs `body` on the JavaScript thread and waits for its result. Called on main.
  func onScript<R>(_ body: @escaping () throws -> R) throws -> R {
    try cross(to: .script, patience: Self.hostPatience, waitsForEnd: false, body)
  }

  /// Runs `body` on the JavaScript thread on a later turn, in order with main's other calls.
  func postToScript(_ body: @escaping () -> Void) {
    enqueue(Call(body), for: .script)
  }

  /// Runs what main asked for. On the JavaScript thread, when `wake` made it call back.
  package func drain() {
    while let call = take(for: .script) { finish(call) }
  }

  private func close() {
    monitor.lock()
    closed = true
    forScript.removeAll()
    monitor.broadcast()
    monitor.unlock()
  }

  private func enqueue(_ call: Call, for side: Side) {
    monitor.lock()
    if side == .script, closed { return monitor.unlock() }
    if side == .main { forMain.append(call) } else { forScript.append(call) }
    // The other thread may be waiting for this one, and serves its calls then.
    monitor.broadcast()
    monitor.unlock()
    switch side {
    case .main: DispatchQueue.main.async { [self] in while let call = take(for: .main) { finish(call) } }
    case .script: wake()
    }
  }

  private func take(for side: Side) -> Call? {
    monitor.lock()
    defer { monitor.unlock() }
    return pop(side)
  }

  /// With the monitor held.
  private func pop(_ side: Side) -> Call? {
    switch side {
    case .main:
      guard !forMain.isEmpty else { return nil }
      let call = forMain.removeFirst()
      call.state = .running
      return call
    case .script:
      guard !forScript.isEmpty else { return nil }
      let call = forScript.removeFirst()
      call.state = .running
      return call
    }
  }

  private func finish(_ call: Call) {
    call.run()
    monitor.lock()
    call.state = .done
    monitor.broadcast()
    monitor.unlock()
  }

  /// Hands `body` to the other side and waits, serving this side's own queue. `waitsForEnd`: once the call runs, wait
  /// for it without a limit (host code on main); otherwise the limit covers the whole call.
  private func cross<R>(to side: Side, patience: TimeInterval, waitsForEnd: Bool, _ body: @escaping () throws -> R) throws -> R {
    var result: Result<R, any Error>?
    let call = Call { result = Result { try body() } }
    enqueue(call, for: side)
    let mine: Side = side == .main ? .script : .main
    var deadline = Date().addingTimeInterval(patience)

    monitor.lock()
    while call.state != .done {
      if let next = pop(mine) {
        monitor.unlock()
        finish(next)
        monitor.lock()
        deadline = Date().addingTimeInterval(patience)
        continue
      }
      // Host code that already runs is waited for; nothing else is worth waiting for once the runtime goes away.
      if closed, side == .script || call.state == .waiting {
        withdraw(call, from: side)
        monitor.unlock()
        throw Interruption.closed
      }
      if waitsForEnd, call.state == .running {
        monitor.wait()
      } else if !monitor.wait(until: deadline), call.state != .done, !hasWork(mine) {
        if waitsForEnd, call.state == .running { continue }
        withdraw(call, from: side)
        monitor.unlock()
        throw Interruption.timedOut
      }
    }
    monitor.unlock()
    return try result!.get()
  }

  private func hasWork(_ side: Side) -> Bool { side == .main ? !forMain.isEmpty : !forScript.isEmpty }

  private func withdraw(_ call: Call, from side: Side) {
    if side == .main { forMain.removeAll { $0 === call } } else { forScript.removeAll { $0 === call } }
  }

  /// Why a wait ended without an answer; `ContractCore` names the contract and member.
  enum Interruption: Error {
    case timedOut
    case closed

    var reason: ContractError.Reason { self == .timedOut ? .timedOut : .runtimeGone }
  }

  // MARK: Mirrors

  private let mirrorsLock = NSLock()
  private var mirrors: [RelayKey: AnyObject] = [:]

  /// The mirror of one host value for this runtime, made on main the first time JavaScript uses it.
  func mirror<T: Sendable>(_ value: ConsumedValue<T>) throws -> ValueMirror<T> {
    if let known = mirrorsLock.withLock({ mirrors[value.key] }) as? ValueMirror<T> { return known }
    return try onMain { [self] in
      if let known = mirrorsLock.withLock({ mirrors[value.key] }) as? ValueMirror<T> { return known }
      let made = ValueMirror(value)
      mirrorsLock.withLock { mirrors[value.key] = made }
      return made
    }
  }
}

/// A host value as JavaScript on its own thread reads it: main writes each change here before it tells anyone, so
/// `read` answers with the latest value and does not wait for main.
final class ValueMirror<T: Sendable>: @unchecked Sendable {
  private let lock = NSRecursiveLock()
  private var state: Result<T, any Error>
  private var last: T?
  private var listeners: [UInt64: (T) -> Void] = [:]
  private var nextToken: UInt64 = 0

  @MainActor
  init(_ value: ConsumedValue<T>) {
    state = Result { try value.current }
    last = try? state.get()
    value.follow { [weak self] in self?.receive($0) }
  }

  func read() throws -> T { try lock.withLock { state }.get() }

  /// Every change after this returns reaches `listener`, on main.
  func add(_ listener: @escaping (T) -> Void) -> UInt64 {
    lock.withLock {
      nextToken += 1
      listeners[nextToken] = listener
      return nextToken
    }
  }

  func remove(_ token: UInt64) { lock.withLock { listeners[token] = nil } }

  @MainActor
  private func receive(_ next: Result<T, any Error>) {
    lock.withLock {
      state = next
      guard let value = try? next.get() else { return }
      if let last, valuesEqual(last, value) { return }
      last = value
      for listener in listeners.values { listener(value) }
    }
  }
}
