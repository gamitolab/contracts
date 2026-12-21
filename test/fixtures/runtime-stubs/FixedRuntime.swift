// A stub of the fixed iOS runtime, only so that the app-facing Swift the generator emits can be
// type-checked: the declarations the emitted facade files use, with the isolation they assume. Bodies are empty.
// It is not the runtime, which owns the real declarations and may add to them.

public enum ConsumerTarget: Sendable {
  case anyProvider
  case named(String)
}

public protocol Contract {
  associatedtype Provider
  associatedtype Consumer
  associatedtype Functions
  static var name: String { get }
  static var hash: String { get }
  static func consumer(_ target: ConsumerTarget) -> Consumer
}

@MainActor
public final class ProvidedValue<T: Sendable> {
  public var value: T
  public init(_ value: T) { self.value = value }
}

@MainActor
public final class ValueSubscription: Sendable {
  public func remove() {}
}

@MainActor
public final class ConsumedValue<T: Sendable>: Sendable {
  public var current: T { get throws { fatalError() } }
  public func addListener(_ listener: @escaping (T) -> Void) -> ValueSubscription { fatalError() }
}

public final class JSValueSource<T: Sendable>: Sendable {}

@MainActor
public enum ContractCall {
  public static func sync<C: Contract, R>(_ contract: C.Type, member: String, _ target: ConsumerTarget, host: @MainActor (C.Provider) throws -> R, js: @MainActor (C.Functions) throws -> R) throws -> R { fatalError() }
  public static func promise<C: Contract, R: Sendable>(_ contract: C.Type, member: String, _ target: ConsumerTarget, host: @MainActor (C.Provider) async throws -> R, js: @MainActor (C.Functions) async throws -> R) async throws -> R { fatalError() }
  public static func void<C: Contract>(_ contract: C.Type, member: String, _ target: ConsumerTarget, host: @MainActor (C.Provider) throws -> Void, js: @MainActor (C.Functions) throws -> Void) throws { fatalError() }
  public static func value<C: Contract, T: Sendable>(_ contract: C.Type, member: String, _ target: ConsumerTarget, host: @MainActor (C.Provider) -> ProvidedValue<T>, js: @MainActor (C.Functions) -> JSValueSource<T>) -> ConsumedValue<T> { fatalError() }
}
