// The strings that cross the bridge. The Android runtime (`Names.kt`) and the JavaScript runtime
// (`src/runtime/names.ts`, `REASONS` and `WIRE`) use the same ones; `ErrorTests` pins the exact text.

enum RuntimeNames {
  /// The marked-JSON wire convention. Internal: it crosses the bridge, so it may keep
  /// these spellings whatever the public names become. Must equal `WIRE` in `src/runtime/names.ts`.
  enum Wire {
    static let marker = "contracts-failure"
    static let version = 1
    static let versionKey = "v"
    static let reasonKey = "reason"
    static let contractKey = "contract"
    static let memberKey = "member"
    static let bundleHashKey = "bundleHash"
    static let binaryHashKey = "binaryHash"
    static let messageKey = "message"
    /// Native only (`not-provided-here`); JS ignores unknown keys.
    static let idKey = "id"
  }

  /// Reason values on the wire. Must equal `REASONS` in `src/runtime/names.ts`.
  enum Reason {
    static let noProvider = "no-provider"
    static let notProvidedHere = "not-provided-here"
    static let contractMismatch = "contract-mismatch"
    static let runtimeGone = "runtime-gone"
    static let wrongThread = "wrong-thread"
    static let timedOut = "timed-out"
    static let providerFailed = "provider-failed"
  }

  /// Human sentences after the marked object; the same words as `describe` in `src/runtime/errors.ts`.
  enum Sentence {
    static func noProvider(_ where_: String) -> String { "Nobody provides \(where_)." }
    static func notProvidedHere(_ where_: String) -> String { "The addressed screen does not provide \(where_)." }
    static func contractMismatch(_ contract: String, _ bundle: String, _ binary: String) -> String {
      "Contract \(contract) does not match: bundle \(bundle), binary \(binary). Rebuild the one that is out of date."
    }
    static func runtimeGone(_ where_: String) -> String { "The runtime that served \(where_) is gone." }
    static func wrongThread(_ where_: String) -> String { "\(where_) was called synchronously off the main thread." }
    static func timedOut(_ where_: String) -> String { "\(where_) was not answered in time by the other thread." }
    /// The provider's own message, as JS writes it after its marked object, so both directions read alike.
    static func providerFailed(_ message: String) -> String { message }
  }
}
