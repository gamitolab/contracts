/// The handle of one provided line: withdraw it, or turn it off and on.
@MainActor
public final class Provision: Sendable {
  private weak var runtime: ContractRuntime?
  /// Nil until the line is in the list: a provider registered from JavaScript's own thread joins it on a later turn,
  /// before any call made through this handle.
  private(set) var lineId: UInt64?
  /// The contract the line provides (for errors raised off the main thread).
  nonisolated let contract: String
  /// The runtime that provides it, when JavaScript has a thread of its own.
  nonisolated let script: JSRuntime?

  init(runtime: ContractRuntime, lineId: UInt64, contract: String) {
    self.runtime = runtime
    self.lineId = lineId
    self.contract = contract
    script = nil
  }

  nonisolated init(contract: String, script: JSRuntime?) {
    self.contract = contract
    self.script = script
  }

  func attach(to runtime: ContractRuntime, lineId: UInt64) {
    self.runtime = runtime
    self.lineId = lineId
  }

  /// A disabled line answers no rule; enabling it again restores it.
  public func setEnabled(_ enabled: Bool) {
    if let lineId { runtime?.setEnabled(lineId: lineId, enabled) }
  }

  /// Removes the line. Calling it again does nothing.
  public func withdraw() {
    if let lineId { runtime?.withdraw(lineId: lineId) }
  }
}
