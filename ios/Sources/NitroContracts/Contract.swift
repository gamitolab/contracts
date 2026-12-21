/// Whom a consumer addresses: whoever the routing rules pick, or one named provider scope (the explicit form).
/// Frozen: the binary's facade is built with library evolution, where an app's `switch` over a non-frozen enum needs
/// `@unknown default` (an error in Swift 6 without it).
@frozen
public enum ConsumerTarget: Sendable, Hashable {
  /// Resolution rules 2, 3 and 4: the latest active scope that provides, else a module-level provider, else a failure.
  case anyProvider
  /// Resolution rule 1: only the enabled line of the scope with this id.
  case named(String)
}

/// What every generated contract token (`enum Shop: Contract`) conforms to.
public protocol Contract {
  /// What the host implements (`any ShopProvider`).
  associatedtype Provider
  /// What `consume` returns (`ShopConsumer`).
  associatedtype Consumer
  /// The closures built from functions provided by JavaScript (`ShopFunctions`).
  associatedtype Functions
  /// The contract's name as written in the contract file.
  static var name: String { get }
  /// The binary's hash of the contract.
  static var hash: String { get }
  /// A consumer bound to `target`.
  static func consumer(_ target: ConsumerTarget) -> Consumer
}
