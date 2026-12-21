import Foundation

/// What the generated Nitro adapters (core module) call. `package`: not part of the app-facing API.
@MainActor
package enum ContractCore {
  // MARK: JavaScript's thread

  /// JS says hello (static `connect(drain, surfaceChanged)`), before its first consume or provide. `wake` makes JS
  /// call `drain()` later, on its own thread; JavaScript that runs on main is never woken. `surfaceChanged` tells it
  /// which surfaces are active.
  package nonisolated static func connect(wake: @escaping () -> Void, surfaceChanged: ((String, Bool) -> Void)? = nil) {
    JSRuntime.connect(wake: wake, tellJS: surfaceChanged)
  }

  /// JS runs what main asked of it (static `drain()`).
  package nonisolated static func drain() {
    guard let script = JSRuntime.current, script.isCurrent else { return }
    script.drain()
  }

  /// The thread the caller's JavaScript runs on, for the calls a provider will get. Nil on main.
  package nonisolated static func scriptThread() -> JSRuntime? {
    guard !Thread.isMainThread, let script = JSRuntime.current, script.isCurrent else { return nil }
    return script
  }

  // MARK: JavaScript → native

  /// A JS call that waits for its answer: `body` runs on main. On main already, directly.
  package nonisolated static func fromJS<C: Contract, R>(
    _ contract: C.Type, member: String?, _ body: @escaping @MainActor () throws -> R
  ) throws -> R {
    if Thread.isMainThread { return try MainActor.assumeIsolated { UncheckedBox(try body()) }.value }
    return try interruptible(C.name, member) { try requireScript(C.name, member).onMain(body) }
  }

  /// A JS call without an answer. On main it runs at once and its failure throws; from JavaScript's own thread it is
  /// posted to main in order, and a failure is reported, since nobody waits for it.
  package nonisolated static func sendFromJS<C: Contract>(
    _ contract: C.Type, member: String, _ body: @escaping @MainActor () throws -> Void
  ) throws {
    if Thread.isMainThread { return try MainActor.assumeIsolated(body) }
    try requireScript(C.name, member).postToMain {
      do { try body() } catch { report(normalize(error, C.self, member: member)) }
    }
  }

  /// A value read by JS: directly on main, from the runtime's mirror on JavaScript's own thread.
  package nonisolated static func readFromJS<T: Sendable>(_ value: ConsumedValue<T>) throws -> T {
    if Thread.isMainThread { return try value.currentFromAnyThread() }
    return try mirror(value).read()
  }

  /// A value listener of JS, dropped when the runtime goes away. From JavaScript's own thread it hears every change
  /// after this returns; JS reads the value after it registers, so no change is lost in between.
  package nonisolated static func listenFromJS<T: Sendable>(
    _ value: ConsumedValue<T>, _ listener: @escaping (T) -> Void
  ) throws -> JSListener {
    if Thread.isMainThread {
      let subscription = value.addListenerFromAnyThread(owner: .js, listener)
      return JSListener { MainActor.assumeIsolated { subscription.remove() } }
    }
    let mirror = try mirror(value)
    let token = mirror.add(listener)
    return JSListener { mirror.remove(token) }
  }

  private nonisolated static func mirror<T: Sendable>(_ value: ConsumedValue<T>) throws -> ValueMirror<T> {
    let contract = value.key.contract, member = value.key.member
    return try interruptible(contract, member) { try requireScript(contract, member).mirror(value) }
  }

  // MARK: Native → JavaScript

  // `@Sendable` bodies: a closure written in main-actor code would otherwise be main-actor code itself, and Swift
  // stops the process when it runs on JavaScript's thread.

  /// A call into a JS function that waits for its answer. `body` runs on JavaScript's thread: this one, or `script`.
  package nonisolated static func callJS<C: Contract, R>(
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
  package nonisolated static func sendToJS<C: Contract>(
    _ script: JSRuntime?, _ contract: C.Type, member: String, _ body: @escaping @Sendable () throws -> Void
  ) throws {
    guard let script, !script.isCurrent else { return try callJS(nil, C.self, member: member, body) }
    script.postToScript {
      do { try body() } catch { report(normalize(error, C.self, member: member)) }
    }
  }

  private nonisolated static func requireScript(_ contract: String, _ member: String?) throws -> JSRuntime {
    guard let script = scriptThread() else { throw ContractError(contract: contract, member: member, reason: .wrongThread) }
    return script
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
  package nonisolated static func checkConsume<C: Contract>(_ contract: C.Type, bundleHash: String) throws {
    guard bundleHash == C.hash else {
      throw ContractError(contract: C.name, member: nil, reason: .contractMismatch(bundleHash: bundleHash, binaryHash: C.hash))
    }
  }

  /// JS provides `C` (static `provide<C>(hash, …)`): adds a React line in the current runtime generation. On a hash
  /// mismatch it stores a refused line, so later consumes fail with `.contractMismatch`, and throws.
  ///
  /// From JavaScript's own thread the line is added on a later main turn, before anything JS asks of main afterwards.
  package nonisolated static func provideFromJS<C: Contract>(
    _ contract: C.Type, bundleHash: String, functions: C.Functions, scope: String?, enabled: Bool
  ) throws -> Provision {
    let matches = bundleHash == C.hash
    let provision = Provision(contract: C.name)
    let functions = UncheckedBox(functions)
    let script = Thread.isMainThread ? nil : try requireScript(C.name, nil)
    let add: @MainActor () -> Void = {
      let runtime = ContractRuntime.shared
      let line = runtime.addReactLine(
        contract: C.name, functions: functions.value, scope: scope, enabled: enabled,
        state: matches ? .provided : .refused(bundleHash: bundleHash, binaryHash: C.hash),
        generation: script?.generation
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
  package nonisolated static func setEnabled(_ provision: Provision, _ enabled: Bool) throws {
    try onRegistration(provision, "setEnabled") { provision.setEnabled(enabled) }
  }

  /// JS withdraws its provider, from its thread.
  package nonisolated static func withdraw(_ provision: Provision) throws {
    try onRegistration(provision, "withdraw") { provision.withdraw() }
  }

  /// In order with the call that provided it. A handle of a runtime that went away has no line left: nothing happens.
  private nonisolated static func onRegistration(_ provision: Provision, _ member: String, _ body: @escaping @MainActor () -> Void) throws {
    if Thread.isMainThread { return MainActor.assumeIsolated(body) }
    try requireScript(provision.contract, member).postToMain(body)
  }

  /// A JS throw or rejection reaching native: the marked payload when the message carries one, otherwise
  /// `.providerFailed(message:)` with the whole text.
  package nonisolated static func providerFailed<C: Contract>(_ contract: C.Type, member: String, _ error: any Error) -> any Error {
    normalize(error, C.self, member: member)
  }

  /// A value provided from JavaScript: `read` is the getter, `subscribe` registers the one listener and returns its
  /// remover; both run on JavaScript's thread. With a thread of its own (`script`), JS starts the value here, while it
  /// provides, so the host reads a cached value and never waits for it.
  package nonisolated static func jsValue<C: Contract, T: Sendable>(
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
    if script != nil { try? source.start() }
    return source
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
    return Wire.parse(text, contract: C.name, member: member)
      ?? ContractError(contract: C.name, member: member, reason: .providerFailed(message: text))
  }
}
