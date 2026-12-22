import Foundation

/// What generated consumers call, one function per member kind. Each call resolves the line at call time,
/// checks the thread and the runtime generation, then calls exactly one provider.
@MainActor
public enum ContractCall {
  /// A synchronous member. Off the main thread it throws `.wrongThread` and runs nothing.
  public nonisolated static func sync<C: Contract, R>(
    _ contract: C.Type, member: String, _ target: ConsumerTarget,
    host: @MainActor (C.Provider) throws -> R,
    js: @MainActor (C.Functions) throws -> R
  ) throws -> R {
    guard Thread.isMainThread else {
      throw ContractError(contract: C.name, member: member, reason: .wrongThread)
    }
    return try withoutActuallyEscaping(host) { host in
      try withoutActuallyEscaping(js) { js in
        let host = UncheckedBox(host), js = UncheckedBox(js)
        return try MainActor.assumeIsolated {
          UncheckedBox(try dispatch(C.self, member: member, target, host: host.value, js: js.value))
        }.value
      }
    }
  }

  /// A Promise member: `async throws`, resolved on the main actor; a failure (no provider included) is thrown from
  /// the `async` call, never trapped. A React provider's call starts on the next main-actor turn and fails with
  /// `.runtimeGone` when its runtime is destroyed before it settles. Cancelling the task ends the wait with
  /// `CancellationError`.
  public static func promise<C: Contract, R: Sendable>(
    _ contract: C.Type, member: String, _ target: ConsumerTarget,
    host: @MainActor (C.Provider) async throws -> R,
    js: @escaping @MainActor (C.Functions) async throws -> R
  ) async throws -> R {
    let line = try route(C.self, member: member, target)
    switch line.origin {
    case let .host(provider):
      guard let provider = provider as? C.Provider else { throw mismatchedLine(C.self, member) }
      do { return try await host(provider) } catch {
        if Task.isCancelled, error is CancellationError { throw error }
        throw ContractCore.hostFailed(error, C.self, member: member)
      }
    case let .react(functions, generation):
      guard let functions = functions as? C.Functions else { throw mismatchedLine(C.self, member) }
      // Tracked per runtime generation, so will-destroy fails it with `.runtimeGone` instead of leaving the host's
      // `await` waiting for a Promise of a runtime that is gone.
      return try await ContractRuntime.shared.trackReactCall(generation: generation, contract: C.name, member: member) {
        do { return try await js(functions) } catch { throw ContractCore.normalize(error, C.self, member: member) }
      }
    }
  }

  /// A member with no result. On the main thread it runs before it returns, a React provider included, in
  /// order with the caller's other calls, and a failure throws like a sync member's. Off the main thread it returns at
  /// once and runs on a later main-thread turn, in the order it was sent; a failure there is dropped, since nobody
  /// waits for it.
  public nonisolated static func void<C: Contract>(
    _ contract: C.Type, member: String, _ target: ConsumerTarget,
    host: @escaping @MainActor (C.Provider) throws -> Void,
    js: @escaping @MainActor (C.Functions) throws -> Void
  ) throws {
    guard Thread.isMainThread else {
      DispatchQueue.main.async {
        MainActor.assumeIsolated { _ = try? dispatch(C.self, member: member, target, host: host, js: js) }
      }
      return
    }
    try MainActor.assumeIsolated { try dispatch(C.self, member: member, target, host: host, js: js) }
  }

  /// A value member: a handle that reads and listens through the line picked at each use. Any thread can make one.
  public nonisolated static func value<C: Contract, T: Sendable>(
    _ contract: C.Type, member: String, _ target: ConsumerTarget,
    host: @escaping @MainActor (C.Provider) -> ProvidedValue<T>,
    js: @escaping @MainActor (C.Functions) -> JSValueSource<T>
  ) -> ConsumedValue<T> {
    ConsumedValue(
      key: RelayKey(contract: C.name, member: member, target: target),
      readLine: { line in
        switch line.origin {
        case let .host(provider):
          guard let provider = provider as? C.Provider else { throw mismatchedLine(C.self, member) }
          return host(provider).value
        case let .react(functions, _):
          guard let functions = functions as? C.Functions else { throw mismatchedLine(C.self, member) }
          let source = js(functions)
          do {
            ContractRuntime.shared.start(source, on: line)
            return try source.current()
          } catch {
            throw ContractCore.normalize(error, C.self, member: member)
          }
        }
      },
      subscribeLine: { line, deliver in
        switch line.origin {
        case let .host(provider):
          guard let provider = provider as? C.Provider else { return {} }
          let value = host(provider)
          let token = value.observe { deliver($0) }
          return { [weak value] in value?.removeObserver(token) }
        case let .react(functions, _):
          guard let functions = functions as? C.Functions else { return {} }
          let source = js(functions)
          ContractRuntime.shared.start(source, on: line)
          let token = source.observe { deliver($0) }
          return { source.removeObserver(token) }
        }
      }
    )
  }

  // MARK: Shared steps

  /// Resolves the line and applies the generation check, before any provider code runs.
  static func route<C: Contract>(_ contract: C.Type, member: String, _ target: ConsumerTarget) throws -> ContractRuntime.Line {
    let runtime = ContractRuntime.shared
    switch runtime.resolve(C.name, target) {
    case let .failure(reason):
      throw ContractError(contract: C.name, member: member, reason: reason)
    case let .success(line):
      if let generation = line.generation, generation != runtime.generation {
        throw ContractError(contract: C.name, member: member, reason: .runtimeGone)
      }
      return line
    }
  }

  static func dispatch<C: Contract, R>(
    _ contract: C.Type, member: String, _ target: ConsumerTarget,
    host: @MainActor (C.Provider) throws -> R,
    js: @MainActor (C.Functions) throws -> R
  ) throws -> R {
    let line = try route(C.self, member: member, target)
    switch line.origin {
    case let .host(provider):
      guard let provider = provider as? C.Provider else { throw mismatchedLine(C.self, member) }
      do { return try host(provider) } catch { throw ContractCore.hostFailed(error, C.self, member: member) }
    case let .react(functions, _):
      guard let functions = functions as? C.Functions else { throw mismatchedLine(C.self, member) }
      do { return try js(functions) } catch { throw ContractCore.normalize(error, C.self, member: member) }
    }
  }

  /// A line whose stored provider is not of the contract's type: two contracts share a name (the generator refuses
  /// that under contract rule 11). Reported as a mismatch.
  nonisolated static func mismatchedLine<C: Contract>(_ contract: C.Type, _ member: String) -> ContractError {
    ContractError(contract: C.name, member: member, reason: .contractMismatch(bundleHash: "?", binaryHash: C.hash))
  }
}
