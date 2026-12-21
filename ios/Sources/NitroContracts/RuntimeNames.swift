// NAMES of the iOS runtime.
//
// This file is the iOS runtime's one place for them.
//
// - Strings (wire marker, keys, reason values, sentences): change them here, and nowhere else.
// - Swift identifiers: each is declared once, in the file named below. A rename is an edit of that one declaration
//   (plus the generator's name table, `src/generator/emit/names.ts`, for the names the emitted code uses).
//
//   | Name               | What it is                                   | Declared in            |
//   | ------------------ | -------------------------------------------- | ---------------------- |
//   | `Contracts`        | app-facing entry point (provide, consume)    | Contracts.swift        |
//   | `ContractIntegration` | what the code that hosts React reports    | ContractIntegration.swift |
//   | `Contract`         | protocol of a generated contract token       | Contract.swift         |
//   | `ConsumerTarget`   | whom a consumer addresses                    | Contract.swift         |
//   | `ProvidedValue`    | a value the host owns and sets               | Values.swift           |
//   | `ConsumedValue`    | a value read from whoever provides           | Values.swift           |
//   | `ValueSubscription`| returned by `addListener`                    | Values.swift           |
//   | `JSValueSource`    | a React-provided value, cached on native     | Values.swift           |
//   | `Provision`        | handle of one provided line                  | Provision.swift        |
//   | `ContractError`    | the typed error; `reason`; `message`         | ContractError.swift    |
//   | `ContractCall`     | what generated consumers call                | ContractCall.swift     |
//   | `ContractCore`     | what generated adapters call (package)       | ContractCore.swift     |
//
//   Reason cases: `.noProvider`, `.notProvidedHere(id:)`, `.contractMismatch(bundleHash:binaryHash:)`,
//   `.runtimeGone`, `.wrongThread`, `.timedOut`, `.providerFailed(message:)`.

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
