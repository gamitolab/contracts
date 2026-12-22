import Foundation

/// What the generated Nitro adapters (core module) call. `@_spi`: not part of the app-facing API.
@MainActor
@_spi(Generated) public enum ContractCore {
  // MARK: JavaScript's thread

  /// JS says hello (static `connect(drain, surfaceChanged)`), before its first consume or provide. `wake` makes JS
  /// call `drain()` later, on its own thread; JavaScript that runs on main is never woken. `ping` calls it at once, and
  /// throws when it is not there any more. `surfaceChanged` tells it which surfaces are active.
  public nonisolated static func connect(
    wake: @escaping () -> Void, ping: (() throws -> Void)? = nil, surfaceChanged: ((String, Bool) -> Void)? = nil
  ) {
    JSRuntime.connect(wake: wake, ping: ping, tellJS: surfaceChanged)
  }

  /// JS runs what main asked of it (static `drain()`).
  public nonisolated static func drain() { JSRuntime.caller?.drain() }

  /// The runtime whose JavaScript is calling, for the calls its provider will get. Nil when it lives on main.
  public nonisolated static func scriptThread() -> JSRuntime? {
    guard let script = JSRuntime.caller, script.hasOwnThread else { return nil }
    return script
  }

  /// `scriptThread()` for a call that names itself when no JavaScript runs on this thread.
  private nonisolated static func script(_ contract: String, _ member: String?) throws -> JSRuntime? {
    let script = scriptThread()
    if script == nil, !Thread.isMainThread { throw ContractError(contract: contract, member: member, reason: .wrongThread) }
    return script
  }

  // MARK: JavaScript → native

  /// A JS call that waits for its answer: `body` runs on main. On main already, directly.
  public nonisolated static func fromJS<C: Contract, R>(
    _ contract: C.Type, member: String?, _ body: @escaping @MainActor () throws -> R
  ) throws -> R {
    guard let script = try script(C.name, member) else { return try MainActor.assumeIsolated { UncheckedBox(try body()) }.value }
    return try interruptible(C.name, member) { try script.onMain(body) }
  }

  /// A JS call without an answer. On main it runs at once and its failure throws; from JavaScript's own thread it is
  /// posted to main in order, and a failure is reported, since nobody waits for it.
  public nonisolated static func sendFromJS<C: Contract>(
    _ contract: C.Type, member: String, _ body: @escaping @MainActor () throws -> Void
  ) throws {
    guard let script = try script(C.name, member) else { return try MainActor.assumeIsolated(body) }
    script.postToMain {
      do { try body() } catch { report(normalize(error, C.self, member: member)) }
    }
  }

  /// A value read by JS: directly on main, from the runtime's mirror on JavaScript's own thread.
  public nonisolated static func readFromJS<T: Sendable>(_ value: ConsumedValue<T>) throws -> T {
    guard let script = try script(value.key.contract, value.key.member) else { return try value.currentFromAnyThread() }
    return try mirror(value, script).read()
  }

  /// A value listener of JS, dropped when the runtime goes away. From JavaScript's own thread it hears every change
  /// after this returns; JS reads the value after it registers, so no change is lost in between.
  public nonisolated static func listenFromJS<T: Sendable>(
    _ value: ConsumedValue<T>, _ listener: @escaping (T) -> Void
  ) throws -> JSListener {
    guard let script = try script(value.key.contract, value.key.member) else {
      let subscription = value.addListenerFromAnyThread(owner: .js, listener)
      return JSListener { MainActor.assumeIsolated { subscription.remove() } }
    }
    if script.isClosed { return JSListener {} } // nothing changes any more for a runtime that ended
    let mirror = try mirror(value, script)
    let token = mirror.add(listener)
    return JSListener { mirror.remove(token) }
  }

  private nonisolated static func mirror<T: Sendable>(_ value: ConsumedValue<T>, _ script: JSRuntime) throws -> ValueMirror<T> {
    try interruptible(value.key.contract, value.key.member) { try script.mirror(value) }
  }

  // MARK: Native → JavaScript

  // `@Sendable` bodies: a closure written in main-actor code would otherwise be main-actor code itself, and Swift
  // stops the process when it runs on JavaScript's thread.

  /// A call into a JS function that waits for its answer. `body` runs on JavaScript's thread: this one, or `script`.
  public nonisolated static func callJS<C: Contract, R>(
    _ script: JSRuntime?, _ contract: C.Type, member: String, _ body: @escaping @Sendable () throws -> R
  ) throws -> R {
    do {
      guard let script, !script.isCurrent else { return try body() }
      return try interruptible(C.name, member) { try script.onScript(body) }
    } catch {
      throw normalize(error, C.self, member: member)
    }
  }

  /// A call into a JS function without an answer: at once when JavaScript runs on this thread, otherwise posted to
  /// its thread in order.
  public nonisolated static func sendToJS<C: Contract>(
    _ script: JSRuntime?, _ contract: C.Type, member: String, _ body: @escaping @Sendable () throws -> Void
  ) throws {
    guard let script, !script.isCurrent else { return try callJS(nil, C.self, member: member, body) }
    script.postToScript {
      do { try body() } catch { report(normalize(error, C.self, member: member)) }
    }
  }

  /// A call into a JS function that returns a Promise. `start` runs on JavaScript's thread, this one or `script`, and
  /// calls it; so does what it then hands to `JSAnswer`, because only that thread may read a buffer of JavaScript. React
  /// is not asked when the caller has been cancelled before its turn comes.
  public static func awaitJS<C: Contract, R: Sendable>(
    _ script: JSRuntime?, _ contract: C.Type, member: String, _ start: @escaping @Sendable (JSAnswer<R>) throws -> Void
  ) async throws -> R {
    let answer = JSAnswer<R>()
    do {
      return try await withTaskCancellationHandler {
        try await withCheckedThrowingContinuation { continuation in
          answer.wait(continuation)
          let begin = {
            guard !answer.isSettled else { return }
            do { try start(answer) } catch { answer.reject(error) }
          }
          if let script, !script.isCurrent { script.postToScript(begin) } else { begin() }
        }
      } onCancel: { answer.reject(CancellationError()) }
    } catch {
      throw normalize(error, C.self, member: member)
    }
  }

  private nonisolated static func interruptible<R>(_ contract: String, _ member: String?, _ body: () throws -> R) throws -> R {
    do { return try body() } catch let interruption as JSRuntime.Interruption {
      throw ContractError(contract: contract, member: member, reason: interruption.reason)
    }
  }

  /// Where the failure of a call that nobody waits for goes: the system log.
  nonisolated(unsafe) static var report: (ContractError) -> Void = { NSLog("%@", "[\($0.contract)] a call without an answer failed: \($0.message)") }

  // MARK: Consume and provide

  /// JS consumes `C` (static `consume<C>(hash)`): the bundle's hash must equal the binary's.
  public nonisolated static func checkConsume<C: Contract>(_ contract: C.Type, bundleHash: String) throws {
    guard bundleHash == C.hash else {
      throw ContractError(contract: C.name, member: nil, reason: .contractMismatch(bundleHash: bundleHash, binaryHash: C.hash))
    }
  }

  /// JS provides `C` (static `provide<C>(hash, …)`): adds a React line in the current runtime generation. On a hash
  /// mismatch it stores a refused line, so later consumes fail with `.contractMismatch`, and throws.
  ///
  /// From JavaScript's own thread the line is added on a later main turn, before anything JS asks of main afterwards.
  public nonisolated static func provideFromJS<C: Contract>(
    _ contract: C.Type, bundleHash: String, functions: C.Functions, scope: String?, enabled: Bool
  ) throws -> Provision {
    let matches = bundleHash == C.hash
    let script = try script(C.name, nil), caller = JSRuntime.caller
    let provision = Provision(contract: C.name, script: script)
    let functions = UncheckedBox(functions)
    let add: @MainActor () -> Void = {
      // A runtime that has ended provides nothing: its line would hide the ones that do answer.
      guard let caller, !caller.isClosed else { return }
      let runtime = ContractRuntime.shared
      let line = runtime.addReactLine(
        contract: C.name, functions: functions.value, scope: scope, enabled: enabled,
        state: matches ? .provided : .refused(bundleHash: bundleHash, binaryHash: C.hash)
      )
      provision.attach(to: runtime, lineId: line.id)
    }
    if let script { script.postToMain(add) } else { MainActor.assumeIsolated(add) }
    guard matches else {
      throw ContractError(contract: C.name, member: nil, reason: .contractMismatch(bundleHash: bundleHash, binaryHash: C.hash))
    }
    return provision
  }

  /// JS turns its provider on or off, from its thread.
  public nonisolated static func setEnabled(_ provision: Provision, _ enabled: Bool) throws {
    try onRegistration(provision, "setEnabled") { provision.setEnabled(enabled) }
  }

  /// JS withdraws its provider, from its thread.
  public nonisolated static func withdraw(_ provision: Provision) throws {
    try onRegistration(provision, "withdraw") { provision.withdraw() }
  }

  /// In order with the call that provided it. A runtime that ended took its lines with it: nothing is left to do.
  private nonisolated static func onRegistration(_ provision: Provision, _ member: String, _ body: @escaping @MainActor () -> Void) throws {
    if let script = provision.script {
      if !script.isClosed { script.postToMain(body) }
    } else if try script(provision.contract, member) == nil {
      MainActor.assumeIsolated(body)
    }
  }

  /// A JS throw or rejection reaching native: the marked payload when the message carries one, otherwise
  /// `.providerFailed(message:)` with the whole text.
  public nonisolated static func providerFailed<C: Contract>(_ contract: C.Type, member: String, _ error: any Error) -> any Error {
    normalize(error, C.self, member: member)
  }

  /// A value provided from JavaScript: `read` is the getter, `subscribe` registers the one listener and returns its
  /// remover; both run on JavaScript's thread. With a thread of its own (`script`), JS starts the value here, while it
  /// provides, so the host reads a cached value and never waits for it. In a synchronous event that thread waits for
  /// main, so the host's first read starts it.
  public nonisolated static func jsValue<C: Contract, T: Sendable>(
    _ script: JSRuntime?, _ contract: C.Type, member: String,
    read: @escaping @Sendable () throws -> T,
    subscribe: @escaping @Sendable (@escaping (T) -> Void) throws -> () -> Void
  ) -> JSValueSource<T> {
    let source = JSValueSource<T>(
      script: script,
      read: { try callJS(script, C.self, member: member, read) },
      subscribe: { onChange in
        let onChange = UncheckedBox(onChange)
        return try callJS(script, C.self, member: member) { try subscribe(onChange.value) }
      }
    )
    // A provider whose first value cannot be read yet starts at the host's first read, as on main.
    if script != nil, !Thread.isMainThread { try? source.start() }
    return source
  }

  // MARK: Nitro 0.37
  // Its Swift stops the process when an error leaves a synchronous JS function, and it cannot hand JavaScript a native
  // listener. So a failure comes back as text, and JavaScript says that a value changed.

  /// The value a JS function answered with, or its failure thrown.
  public nonisolated static func unwrap<T>(_ value: T?, error: String?) throws -> T {
    try check(error)
    guard let value else { throw JSFailure("It answered without a value.") }
    return value
  }

  /// Throws the failure a JS function returned, if any.
  public nonisolated static func check(_ error: String?) throws {
    if let error { throw JSFailure(error) }
  }

  /// `jsValue` for a value whose changes JavaScript announces through `changes`.
  public nonisolated static func jsValue<C: Contract, T: Sendable>(
    _ script: JSRuntime?, _ contract: C.Type, member: String, changes: ValueChanges, read: @escaping @Sendable () throws -> T
  ) -> JSValueSource<T> {
    jsValue(script, C.self, member: member, read: read) { onChange in
      changes.follow(member) { if let value = try? read() { onChange(value) } }
    }
  }

  /// A host provider's own error as a `ContractError`: `.providerFailed` with its whole text. Never parsed for the wire
  /// marker, which only errors that crossed from JavaScript carry. A `ContractError` passes through unchanged.
  nonisolated static func hostFailed<C: Contract>(_ error: any Error, _ contract: C.Type, member: String) -> ContractError {
    if let error = error as? ContractError { return error }
    return ContractError(contract: C.name, member: member, reason: .providerFailed(message: String(describing: error)))
  }

  /// An error that crossed from JavaScript as a `ContractError`. A `ContractError` passes through unchanged.
  nonisolated static func normalize<C: Contract>(_ error: any Error, _ contract: C.Type, member: String) -> ContractError {
    if let error = error as? ContractError { return error }
    // Nitro's `RuntimeError` describes itself with its message (nitro-core `RuntimeError.swift`).
    let text = String(describing: error)
    if let error = Wire.parse(text, contract: C.name, member: member) { return error }
    if JSRuntime.endIfGone() { return ContractError(contract: C.name, member: member, reason: .runtimeGone) }
    // What Nitro, 0.37 and 1.0, says of a promise that JavaScript's collector took before it settled.
    let isDropped = text.range(of: "Timeouted.*Promise.*was destroyed", options: .regularExpression) != nil
    let message = isDropped ? "React dropped the promise without an answer." : text
    return ContractError(contract: C.name, member: member, reason: .providerFailed(message: message))
  }
}

/// What a React provider's Promise settles with: the first outcome counts, on whatever thread it comes.
@_spi(Generated) public final class JSAnswer<R: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<R, any Error>?
  private var outcome: Result<R, any Error>?

  init() {}

  /// Whether nobody waits any more.
  var isSettled: Bool { lock.withLock { outcome != nil } }

  fileprivate func wait(_ continuation: CheckedContinuation<R, any Error>) {
    let outcome = lock.withLock {
      if self.outcome == nil { self.continuation = continuation }
      return self.outcome
    }
    if let outcome { continuation.resume(with: outcome) }
  }

  /// `value` turns what JavaScript settled with into the app's type, here and now.
  public func resolve(_ value: () throws -> R) { settle(Result { try value() }) }

  public func reject(_ error: any Error) { settle(.failure(error)) }

  private func settle(_ outcome: Result<R, any Error>) {
    let continuation = lock.withLock {
      guard self.outcome == nil else { return nil as CheckedContinuation<R, any Error>? }
      self.outcome = outcome
      defer { self.continuation = nil }
      return self.continuation
    }
    continuation?.resume(with: outcome)
  }
}

/// A failure JavaScript handed over as text.
private struct JSFailure: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}

/// The values of one React provider that JavaScript announces changes of. Called on JavaScript's thread; the listener
/// of a value may be removed from main.
@_spi(Generated) public final class ValueChanges: @unchecked Sendable {
  private let lock = NSLock()
  private var listeners: [String: () -> Void] = [:]

  public init() {}

  /// Calls `listener` each time `member` changes, until the returned closure runs.
  func follow(_ member: String, _ listener: @escaping () -> Void) -> () -> Void {
    lock.withLock { listeners[member] = listener }
    return { [weak self] in self?.lock.withLock { self?.listeners[member] = nil } }
  }

  public func changed(_ member: String) {
    lock.withLock { listeners[member] }?()
  }
}
