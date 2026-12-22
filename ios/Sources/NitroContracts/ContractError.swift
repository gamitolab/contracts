/// The library's typed error. Its `description` is the marked-JSON message (`Wire`), which is
/// what Nitro hands to JavaScript (`String(describing:)`), so the JS half rebuilds the same error.
public struct ContractError: Error, Sendable, Equatable, CustomStringConvertible {
  /// Why the call failed. Frozen for the same reason as `ConsumerTarget`.
  @frozen
  public enum Reason: Sendable, Equatable {
    /// Nobody provides the contract (resolution rule 4).
    case noProvider
    /// The addressed provider scope has no enabled line (resolution rule 1).
    case notProvidedHere(id: String)
    /// The bundle and the binary were built from different versions of the contract.
    case contractMismatch(bundleHash: String, binaryHash: String)
    /// The JavaScript runtime that provided it is gone.
    case runtimeGone
    /// A synchronous call made off the main thread.
    case wrongThread
    /// The other side did not answer a synchronous call in time. Only when JavaScript has its own thread.
    case timedOut
    /// The provider threw or rejected, or React dropped its Promise and nothing can settle it any more.
    case providerFailed(message: String)
  }

  /// The contract's name.
  public let contract: String
  /// The member called, when there was one.
  public let member: String?
  /// The cause.
  public let reason: Reason

  public init(contract: String, member: String?, reason: Reason) {
    self.contract = contract
    self.member = member
    self.reason = reason
  }

  /// The marked message: marker, flat JSON object, one space, a sentence.
  public var description: String { Wire.message(for: self) }

  /// The human message alone, without the marked object (`message`, as in JS and Kotlin).
  public var message: String { Wire.sentence(for: self) }
}
