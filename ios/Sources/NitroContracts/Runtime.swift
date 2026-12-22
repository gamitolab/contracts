import Foundation

/// The native line list, the surfaces, the value relays and the lifecycle of the JavaScript runtime. Confined to the
/// main thread. One shared instance.
@MainActor
final class ContractRuntime {
  private(set) static var shared = ContractRuntime()

  /// Tests only: a fresh shared runtime with no lines.
  static func resetShared() -> ContractRuntime {
    shared = ContractRuntime()
    return shared
  }

  // MARK: State

  enum Origin {
    case host(Any)
    case react(Any, generation: UInt64)
  }

  enum LineState {
    case provided
    case refused(bundleHash: String, binaryHash: String)
  }

  @MainActor
  final class Line {
    let id: UInt64
    let contract: String
    let scope: String?
    var enabled: Bool
    let origin: Origin
    let state: LineState
    /// React value sources started on this line, stopped when the line goes.
    var startedSources: [ObjectIdentifier: any StartedSource] = [:]

    init(id: UInt64, contract: String, scope: String?, enabled: Bool, origin: Origin, state: LineState) {
      self.id = id
      self.contract = contract
      self.scope = scope
      self.enabled = enabled
      self.origin = origin
      self.state = state
    }

    var isReact: Bool { if case .react = origin { return true } else { return false } }
    var generation: UInt64? { if case let .react(_, generation) = origin { return generation } else { return nil } }
    var isProvided: Bool { if case .provided = state { return true } else { return false } }
  }

  /// A surface the integration reported. `activatedAt` orders the activations; later is higher.
  private struct Surface {
    var isActive: Bool
    var activatedAt: UInt64
  }

  private var surfaces: [String: Surface] = [:]
  private var activations: UInt64 = 0
  /// Tells JavaScript about a surface, so a covered screen does not render.
  private var tellJS: ((String, Bool) -> Void)?
  /// The JavaScript runtime that provides now; 0 before the first one says hello.
  private(set) var generation: UInt64 = 0
  private var nextLineId: UInt64 = 1
  private(set) var lines: [Line] = []
  /// Contracts (and scopes) whose React lines a runtime loss removed; failures read `runtimeGone` until ready.
  private var goneLines: [(contract: String, scope: String?)] = []
  private var relays: [RelayKey: Relay] = [:]
  /// A host call awaiting a React Promise member, and how to end the wait.
  private struct PendingReactCall {
    let generation: UInt64
    let contract: String
    let member: String
    let fail: @MainActor (any Error) -> Void
  }

  /// By call id.
  private var pendingReactCalls: [UInt64: PendingReactCall] = [:]
  private var nextCallId: UInt64 = 1

  var pendingReactCallCount: Int { pendingReactCalls.count }

  // MARK: Surfaces

  func setSurface(_ id: String, isActive: Bool) {
    if isActive { activations += 1 }
    surfaces[id] = Surface(isActive: isActive, activatedAt: isActive ? activations : surfaces[id]?.activatedAt ?? 0)
    surfaceChanged(id, isActive)
  }

  func removeSurface(_ id: String) {
    guard surfaces.removeValue(forKey: id) != nil else { return }
    surfaceChanged(id, true)
  }

  private func surfaceChanged(_ id: String, _ isActive: Bool) {
    tellJS?(id, isActive)
    reattachAll()
  }

  /// When the surface became active, nil while it is not. One that nobody reported is active since the beginning.
  private func activation(of id: String) -> UInt64? {
    guard let surface = surfaces[id] else { return 0 }
    return surface.isActive ? surface.activatedAt : nil
  }

  // MARK: Adding and removing lines

  /// A host provider: one host line per contract, a later one replaces it.
  func addHostLine(contract: String, provider: Any) -> Line {
    removeLines(reattach: false) { $0.contract == contract && !$0.isReact }
    return append(contract: contract, scope: nil, enabled: true, origin: .host(provider), state: .provided)
  }

  /// A React provider. A module-level one replaces the previous module-level React line of the contract; a refused
  /// one replaces the refused line of the same contract and scope, as on Android.
  /// `generation`: of the runtime that provides, when it is known (`ScriptThread`); by default the current one. Nil
  /// when that runtime has ended: its line comes too late.
  func addReactLine(
    contract: String, functions: Any, scope: String?, enabled: Bool, state: LineState, generation: UInt64? = nil
  ) -> Line? {
    guard generation == nil || generation == self.generation else { return nil }
    switch state {
    case .provided where scope == nil:
      removeLines(reattach: false) { $0.contract == contract && $0.isReact && $0.scope == nil && $0.isProvided }
    case .refused:
      removeLines(reattach: false) { $0.contract == contract && $0.scope == scope && !$0.isProvided }
    case .provided:
      break
    }
    return append(contract: contract, scope: scope, enabled: enabled, origin: .react(functions, generation: self.generation), state: state)
  }

  private func append(contract: String, scope: String?, enabled: Bool, origin: Origin, state: LineState) -> Line {
    let line = Line(id: nextLineId, contract: contract, scope: scope, enabled: enabled, origin: origin, state: state)
    nextLineId += 1
    lines.append(line)
    reattach(contract: contract)
    return line
  }

  func withdraw(lineId: UInt64) {
    removeLines { $0.id == lineId }
  }

  func setEnabled(lineId: UInt64, _ enabled: Bool) {
    guard let line = lines.first(where: { $0.id == lineId }), line.enabled != enabled else { return }
    line.enabled = enabled
    reattach(contract: line.contract)
  }

  /// `reattach: false` when a line is replaced: relays re-resolve once, after the new line is in (no value from a
  /// third line in between).
  private func removeLines(callingJS: Bool = true, reattach: Bool = true, where predicate: (Line) -> Bool) {
    let removed = lines.filter(predicate)
    guard !removed.isEmpty else { return }
    lines.removeAll(where: predicate)
    for line in removed { stopSources(of: line, callingJS: callingJS) }
    guard reattach else { return }
    for contract in Set(removed.map(\.contract)) { self.reattach(contract: contract) }
  }

  /// Records a React value source used through `line`, so the line's removal stops it.
  func start<T: Sendable>(_ source: JSValueSource<T>, on line: Line) {
    line.startedSources[ObjectIdentifier(source)] = source
  }

  private func stopSources(of line: Line, callingJS: Bool) {
    for source in line.startedSources.values { source.stop(callingJS: callingJS) }
    line.startedSources = [:]
  }

  // MARK: Resolution (the four resolution rules)

  enum Resolution {
    case success(Line)
    case failure(ContractError.Reason)

    var line: Line? { if case let .success(line) = self { return line } else { return nil } }
  }

  /// Picks the one line that answers. Reads only the list and the surfaces; runs no provider code.
  func resolve(_ contract: String, _ target: ConsumerTarget) -> Resolution {
    let generation = self.generation
    let ofContract = lines.filter { $0.contract == contract }
    func live(_ line: Line) -> Bool { line.isProvided && (line.generation == nil || line.generation == generation) }
    func stale(_ line: Line) -> Bool { line.isProvided && line.generation != nil && line.generation != generation }
    // A refused line of the current generation turns "nobody" into a mismatch.
    let refused = ofContract.lazy.compactMap { line -> ContractError.Reason? in
      guard case let .refused(bundleHash, binaryHash) = line.state, line.generation == generation else { return nil }
      return .contractMismatch(bundleHash: bundleHash, binaryHash: binaryHash)
    }.last

    // Resolution rule 1: the app named the scope. Activity is not checked; disabled lines never answer.
    if case let .named(scope) = target {
      if let line = ofContract.filter({ live($0) && $0.enabled && $0.scope == scope }).max(by: { $0.id < $1.id }) {
        return .success(line)
      }
      if let refused { return .failure(refused) }
      let gone = goneLines.contains { $0.contract == contract && $0.scope == scope }
        || ofContract.contains { stale($0) && $0.enabled && $0.scope == scope }
      return .failure(gone ? .runtimeGone : .notProvidedHere(id: scope))
    }

    // Resolution rule 2: of the enabled lines whose scope is active, the scope that became active last; then the latest line.
    let active = ofContract.compactMap { line -> (line: Line, activatedAt: UInt64)? in
      guard live(line), line.enabled, let scope = line.scope,
            let activatedAt = activation(of: scope) else { return nil }
      return (line, activatedAt)
    }
    if let best = active.max(by: { ($0.activatedAt, $0.line.id) < ($1.activatedAt, $1.line.id) }) {
      return .success(best.line)
    }

    // Resolution rule 3: a module-level line, the latest of either side.
    if let line = ofContract.filter({ live($0) && $0.enabled && $0.scope == nil }).max(by: { $0.id < $1.id }) {
      return .success(line)
    }

    // Resolution rule 4: nobody; the cause says why.
    if let refused { return .failure(refused) }
    let gone = goneLines.contains { $0.contract == contract } || ofContract.contains { stale($0) && $0.enabled }
    return .failure(gone ? .runtimeGone : .noProvider)
  }

  // MARK: Calls in flight to React

  /// Runs `body` (a host call awaiting a React Promise member of `generation`) so that the end of that generation
  /// fails it with `.runtimeGone`, and cancelling the caller's task with `CancellationError`. The caller resumes exactly
  /// once, with whatever comes first; React is not asked after that, and a later answer is dropped.
  func trackReactCall<R: Sendable>(
    generation: UInt64, contract: String, member: String, _ body: @escaping @MainActor () async throws -> R
  ) async throws -> R {
    try Task.checkCancellation()
    let id = nextCallId
    nextCallId += 1
    let once = ResumeOnce<R>()
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<R, any Error>) in
        MainActor.assumeIsolated {
          once.continuation = continuation
          let call = Task { @MainActor [weak self] in
            guard !Task.isCancelled else { return }
            let result: Result<R, any Error>
            do { result = .success(try await body()) } catch { result = .failure(error) }
            self?.pendingReactCalls[id] = nil
            once.resume(with: result)
          }
          pendingReactCalls[id] = PendingReactCall(generation: generation, contract: contract, member: member) { error in
            call.cancel()
            once.resume(with: .failure(error))
          }
        }
      }
    } onCancel: {
      DispatchQueue.main.async { MainActor.assumeIsolated { self.endReactCall(id, with: CancellationError()) } }
    }
  }

  private func endReactCall(_ id: UInt64, with error: any Error) {
    pendingReactCalls.removeValue(forKey: id)?.fail(error)
  }

  /// Resumes a continuation once; later results are dropped.
  @MainActor
  final class ResumeOnce<R: Sendable> {
    var continuation: CheckedContinuation<R, any Error>?

    func resume(with result: Result<R, any Error>) {
      guard let continuation else { return }
      self.continuation = nil
      continuation.resume(with: result)
    }
  }

  private func failPendingReactCalls(of generation: UInt64) {
    for id in pendingReactCalls.filter({ $0.value.generation <= generation }).keys.sorted() {
      guard let call = pendingReactCalls[id] else { continue }
      endReactCall(id, with: ContractError(contract: call.contract, member: call.member, reason: .runtimeGone))
    }
  }

  // MARK: Lifecycle

  /// JavaScript of a new runtime said hello. `tellJS` reports surfaces to it.
  func runtimeStarted(_ generation: UInt64, tellJS: ((String, Bool) -> Void)?) {
    runtimeEnded(self.generation)
    self.generation = generation
    self.tellJS = tellJS
    goneLines = []
    if let tellJS { for (id, surface) in surfaces { tellJS(id, surface.isActive) } }
    reattachAll()
  }

  /// The runtime of `generation` is gone, or about to be: its lines leave the list without a call into it.
  func runtimeEnded(_ generation: UInt64) {
    guard generation == self.generation else { return }
    tellJS = nil
    failPendingReactCalls(of: generation)
    let react = lines.filter(\.isReact)
    goneLines.append(contentsOf: react.filter(\.isProvided).map { ($0.contract, $0.scope) })
    for relay in relays.values { relay.dropJSListeners() }
    removeLines(callingJS: false) { $0.isReact }
    dropEmptyRelays()
    reattachAll()
  }

  // MARK: Relays

  func relay(for key: RelayKey, make: () -> Relay) -> Relay {
    if let existing = relays[key] { return existing }
    let relay = make()
    relays[key] = relay
    return relay
  }

  /// Removes one listener; a relay left with none is dropped with its upstream subscription.
  func removeListener(_ token: UInt64, from key: RelayKey) {
    guard let relay = relays[key] else { return }
    relay.remove(token)
    guard relay.isEmpty else { return }
    relay.detach()
    relays[key] = nil
  }

  private func dropEmptyRelays() {
    for (key, relay) in relays where relay.isEmpty {
      relay.detach()
      relays[key] = nil
    }
  }

  var relayCount: Int { relays.count }
  func relayFor(_ key: RelayKey) -> Relay? { relays[key] }

  private func reattach(contract: String) {
    for relay in relays.values where relay.key.contract == contract { relay.reattach(notify: true) }
  }

  private func reattachAll() {
    for relay in relays.values { relay.reattach(notify: true) }
  }
}
