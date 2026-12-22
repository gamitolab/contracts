import Foundation

/// Ends a subscription.
typealias Cancel = @MainActor () -> Void

// MARK: - Listeners

/// Who hears the changes of one value, in the order they were added.
@MainActor
final class Listeners<T> {
  private final class Entry {
    let token: UInt64
    let owner: ListenerOwner
    let call: @MainActor (T) -> Void
    var isRemoved = false

    init(token: UInt64, owner: ListenerOwner, call: @escaping @MainActor (T) -> Void) {
      self.token = token
      self.owner = owner
      self.call = call
    }
  }

  private var entries: [Entry] = []
  private var nextToken: UInt64 = 0
  private var changes: UInt64 = 0

  nonisolated init() {}

  var isEmpty: Bool { entries.isEmpty }
  var count: Int { entries.count }
  func count(of owner: ListenerOwner) -> Int { entries.filter { $0.owner == owner }.count }

  func add(owner: ListenerOwner = .native, _ call: @escaping @MainActor (T) -> Void) -> UInt64 {
    nextToken += 1
    entries.append(Entry(token: nextToken, owner: owner, call: call))
    return nextToken
  }

  func remove(_ token: UInt64) { remove { $0.token == token } }
  func removeAll() { remove { _ in true } }
  func removeAll(of owner: ListenerOwner) { remove { $0.owner == owner } }

  private func remove(where matches: (Entry) -> Bool) {
    for entry in entries where matches(entry) { entry.isRemoved = true }
    entries.removeAll { $0.isRemoved }
  }

  /// Tells everyone about a change. One that is removed meanwhile hears nothing. One of them can change the value again:
  /// everyone has heard the newer value when that returns, so nobody hears this one after it.
  func tell(_ value: T) {
    changes += 1
    let change = changes
    for entry in entries where !entry.isRemoved {
      guard change == changes else { return }
      entry.call(value)
    }
  }
}

// MARK: - Provided value (host side)

/// A value the host owns and sets. Listeners are told on the main thread when it changes; setting an equal value
/// (when `T` is `Equatable`, as every generated type is) tells nobody.
@MainActor
public final class ProvidedValue<T: Sendable> {
  /// The current value.
  public private(set) var value: T
  private let listeners = Listeners<T>()

  public nonisolated init(_ value: T) {
    self.value = value
  }

  /// Changes the value and tells every consumer, unless it is equal to the current one.
  public func set(_ newValue: T) {
    if valuesEqual(value, newValue) { return }
    value = newValue
    listeners.tell(newValue)
  }

  func observe(_ observer: @escaping @MainActor (T) -> Void) -> UInt64 { listeners.add(observer) }
  func removeObserver(_ token: UInt64) { listeners.remove(token) }
  var observerCount: Int { listeners.count }
}

// MARK: - Subscription

/// Returned by `addListener`; `remove()` stops the notifications.
@MainActor
public final class ValueSubscription: Sendable {
  private var onRemove: Cancel?

  nonisolated init(onRemove: @escaping Cancel) {
    self.onRemove = onRemove
  }

  /// Stops the notifications. Calling it again does nothing.
  public func remove() {
    let onRemove = self.onRemove
    self.onRemove = nil
    onRemove?()
  }
}

// MARK: - Consumed value

/// A value read from whoever provides it now. `current` and the listeners follow a provider change.
@MainActor
public final class ConsumedValue<T: Sendable>: Sendable {
  let key: RelayKey
  let readLine: @MainActor (ContractRuntime.Line) throws -> T
  let subscribeLine: @MainActor (ContractRuntime.Line, @escaping @MainActor (T) -> Void) -> Cancel

  nonisolated init(
    key: RelayKey,
    readLine: @escaping @MainActor (ContractRuntime.Line) throws -> T,
    subscribeLine: @escaping @MainActor (ContractRuntime.Line, @escaping @MainActor (T) -> Void) -> Cancel
  ) {
    self.key = key
    self.readLine = readLine
    self.subscribeLine = subscribeLine
  }

  /// The provider's current value. Throws `ContractError` when nobody provides it. Main actor: from elsewhere,
  /// `try await value.current`. A caller that reaches it off the main thread anyway (Swift 5 mode, Objective-C)
  /// gets `.wrongThread`.
  public var current: T {
    get throws { try currentFromAnyThread() }
  }

  /// The runtime thread check behind `current`.
  nonisolated func currentFromAnyThread() throws -> T {
    guard Thread.isMainThread else {
      throw ContractError(contract: key.contract, member: key.member, reason: .wrongThread)
    }
    return try MainActor.assumeIsolated { try self.read() }
  }

  private func read() throws -> T {
    switch ContractRuntime.shared.resolve(key.contract, key.target) {
    case let .failure(reason): throw ContractError(contract: key.contract, member: key.member, reason: reason)
    case let .success(line): return try readLine(line)
    }
  }

  /// Calls `listener` on the main thread each time the value changes, including when the provider changes to one
  /// with a different value. Kept while nobody provides. Off the main thread the registration hops to it.
  public func addListener(_ listener: @escaping (T) -> Void) -> ValueSubscription {
    addListenerFromAnyThread(owner: .native, listener)
  }

  /// Tells `follower` what `current` gives now each time it may have changed, a lost provider included, until the
  /// JavaScript runtime goes away. For the mirror of a runtime with its own thread.
  func follow(_ follower: @escaping @MainActor (Result<T, any Error>) -> Void) {
    relay().follow { result in follower(result.map { $0 as! T }) }
  }

  /// The runtime thread check behind `addListener`: off the main thread (Swift 5 mode, Objective-C) the
  /// registration hops to it. A listener of `.js` belongs to JavaScript: dropped when the runtime goes away.
  nonisolated func addListenerFromAnyThread(owner: ListenerOwner, _ listener: @escaping (T) -> Void) -> ValueSubscription {
    let box = UncheckedBox(listener)
    if Thread.isMainThread {
      let token = MainActor.assumeIsolated { self.register(owner: owner, box.value) }
      return ValueSubscription(onRemove: { [key] in ContractRuntime.shared.removeListener(token, from: key) })
    }
    let pending = PendingRegistration()
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        guard !pending.cancelled else { return }
        pending.token = self.register(owner: owner, box.value)
      }
    }
    return ValueSubscription(onRemove: { [key] in
      pending.cancelled = true
      if let token = pending.token { ContractRuntime.shared.removeListener(token, from: key) }
    })
  }

  private func register(owner: ListenerOwner, _ listener: @escaping (T) -> Void) -> UInt64 {
    relay().add(owner: owner) { value in if let value = value as? T { listener(value) } }
  }

  private func relay() -> Relay {
    let runtime = ContractRuntime.shared
    return runtime.relay(for: key) {
      Relay(
        key: key, runtime: runtime,
        read: { [readLine] line in try readLine(line) },
        subscribe: { [subscribeLine] line, deliver in subscribeLine(line) { deliver($0) } }
      )
    }
  }
}

@MainActor
private final class PendingRegistration {
  var cancelled = false
  var token: UInt64?
  nonisolated init() {}
}

/// A value listener JavaScript registered, removed from JavaScript's thread.
@_spi(Generated) public final class JSListener: @unchecked Sendable {
  private let onRemove: () -> Void

  init(_ onRemove: @escaping () -> Void) { self.onRemove = onRemove }

  public func remove() { onRemove() }
}

// MARK: - React-provided value

protocol StartedSource: AnyObject {
  @MainActor func stop(callingJS: Bool)
}

/// A value provided from JavaScript: one JS listener per line, registered on first use, and a cache that
/// native reads. Built by the generated adapters through `ContractCore.jsValue`. Its state is main-thread only, once
/// the provider is registered: JavaScript with its own thread starts it before that.
public final class JSValueSource<T: Sendable>: @unchecked Sendable {
  private let script: JSRuntime?
  private let readJS: () throws -> T
  private let subscribeJS: (@escaping (T) -> Void) throws -> () -> Void
  // Main thread only.
  private var cache: T?
  private var unsubscribe: (() -> Void)?
  private let listeners = Listeners<T>()

  init(script: JSRuntime?, read: @escaping () throws -> T, subscribe: @escaping (@escaping (T) -> Void) throws -> () -> Void) {
    self.script = script
    self.readJS = read
    self.subscribeJS = subscribe
  }

  @MainActor var isStarted: Bool { unsubscribe != nil }

  /// Registers the one JS listener and reads the value once, if not done yet.
  func start() throws {
    guard unsubscribe == nil else { return }
    let remove = try subscribeJS { [weak self] value in
      guard let self else { return }
      if Thread.isMainThread {
        MainActor.assumeIsolated { self.receive(value) }
      } else if let script {
        script.postToMain { self.receive(value) }
      } else {
        DispatchQueue.main.async { MainActor.assumeIsolated { self.receive(value) } }
      }
    }
    do {
      cache = try readJS()
      unsubscribe = remove
    } catch {
      remove()
      throw error
    }
  }

  @MainActor func current() throws -> T {
    try start()
    guard let cache else { throw ContractError(contract: "", member: nil, reason: .runtimeGone) }
    return cache
  }

  @MainActor private func receive(_ value: T) {
    guard unsubscribe != nil else { return }
    if let cache, valuesEqual(cache, value) { return }
    cache = value
    listeners.tell(value)
  }

  @MainActor func observe(_ observer: @escaping @MainActor (T) -> Void) -> UInt64 { listeners.add(observer) }
  @MainActor func removeObserver(_ token: UInt64) { listeners.remove(token) }
}

extension JSValueSource: StartedSource {
  @MainActor func stop(callingJS: Bool) {
    let remove = unsubscribe
    unsubscribe = nil
    cache = nil
    listeners.removeAll()
    if callingJS { remove?() }
  }
}

// MARK: - Relays

struct RelayKey: Hashable, Sendable {
  let contract: String
  let member: String
  let target: ConsumerTarget
}

enum ListenerOwner: Sendable {
  case native
  case js
}

/// One per (contract, member, target) with at least one listener. Follows the line `resolve` picks; never hands a
/// consumer's listener to a provider.
@MainActor
final class Relay {
  let key: RelayKey
  private weak var runtime: ContractRuntime?
  private let read: @MainActor (ContractRuntime.Line) throws -> Any
  private let subscribe: @MainActor (ContractRuntime.Line, @escaping @MainActor (Any) -> Void) -> Cancel
  private let listeners = Listeners<Any>()
  private var attachedLineId: UInt64?
  private var upstream: Cancel?
  private var last: Any?
  private var followers: [@MainActor (Result<Any, any Error>) -> Void] = []

  init(
    key: RelayKey,
    runtime: ContractRuntime,
    read: @escaping @MainActor (ContractRuntime.Line) throws -> Any,
    subscribe: @escaping @MainActor (ContractRuntime.Line, @escaping @MainActor (Any) -> Void) -> Cancel
  ) {
    self.key = key
    self.runtime = runtime
    self.read = read
    self.subscribe = subscribe
  }

  var isEmpty: Bool { listeners.isEmpty && followers.isEmpty }
  var hasUpstream: Bool { upstream != nil }
  func listenerCount(_ owner: ListenerOwner) -> Int { listeners.count(of: owner) }

  func add(owner: ListenerOwner, _ call: @escaping @MainActor (Any) -> Void) -> UInt64 {
    let first = isEmpty
    let token = listeners.add(owner: owner, call)
    if first { reattach(notify: false) }
    return token
  }

  func remove(_ token: UInt64) { listeners.remove(token) }

  /// Adds a follower of JavaScript's: told of every resolution, successful or not, and of every value.
  func follow(_ follower: @escaping @MainActor (Result<Any, any Error>) -> Void) {
    let first = isEmpty
    followers.append(follower)
    if first { reattach(notify: false) }
  }

  func dropJSListeners() {
    listeners.removeAll(of: .js)
    followers = []
  }

  /// Re-runs resolution; on a new line, moves the upstream subscription and delivers that line's value once.
  func reattach(notify: Bool) {
    guard let runtime, !isEmpty else { return }
    let resolution = runtime.resolve(key.contract, key.target)
    let line = resolution.line
    if case let .failure(reason) = resolution {
      tellFollowers(.failure(ContractError(contract: key.contract, member: key.member, reason: reason)))
    }
    if line?.id == attachedLineId, upstream != nil || line == nil { return }
    upstream?()
    upstream = nil
    attachedLineId = line?.id
    guard let line else { return }
    upstream = subscribe(line) { [weak self] value in self?.deliver(value) }
    let value: Any
    do { value = try read(line) } catch {
      // The provider could not give its first value: stay unattached, so the next change of the lines tries again.
      detach()
      return tellFollowers(.failure(error))
    }
    if notify { deliver(value) } else { tellFollowers(.success(value)); last = value }
  }

  private func tellFollowers(_ result: Result<Any, any Error>) {
    for follower in followers { follower(result) }
  }

  func detach() {
    upstream?()
    upstream = nil
    attachedLineId = nil
  }

  private func deliver(_ value: Any) {
    tellFollowers(.success(value))
    if let last, valuesEqual(last, value) { return }
    last = value
    listeners.tell(value)
  }
}

// MARK: - Helpers

/// Structural equality when the value is `Equatable` (every generated type is); otherwise never equal, so the
/// value is always delivered.
func valuesEqual(_ a: Any, _ b: Any) -> Bool {
  guard let a = a as? any Equatable else { return false }
  return a.isEqual(to: b)
}

extension Equatable {
  fileprivate func isEqual(to other: Any) -> Bool {
    guard let other = other as? Self else { return false }
    return self == other
  }
}

struct UncheckedBox<Value>: @unchecked Sendable {
  let value: Value
  init(_ value: Value) { self.value = value }
}
