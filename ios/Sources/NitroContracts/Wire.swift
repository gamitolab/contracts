import Foundation

/// The marked-JSON wire convention: one producer and one parser serve both directions.
///
/// Message: marker, a flat JSON object (string, number or null values; `{` and `}` inside strings escaped as
/// `\u007b` / `\u007d`, so `\{[^{}]*\}` finds the whole object), one space, a sentence.
enum Wire {
  private typealias N = RuntimeNames.Wire
  private typealias R = RuntimeNames.Reason
  private typealias S = RuntimeNames.Sentence

  static func message(for error: ContractError) -> String {
    var fields: [(String, String?)] = [
      (N.reasonKey, reasonValue(error.reason)),
      (N.contractKey, error.contract),
      (N.memberKey, error.member),
    ]
    switch error.reason {
    case let .contractMismatch(bundleHash, binaryHash):
      fields += [(N.bundleHashKey, bundleHash), (N.binaryHashKey, binaryHash)]
    case let .providerFailed(message):
      fields += [(N.messageKey, message)]
    case let .notProvidedHere(id):
      fields += [(N.idKey, id)]
    case .noProvider, .runtimeGone, .wrongThread, .timedOut:
      break
    }
    let body = fields.map { key, value in "\(quote(key)):\(value.map(quote) ?? "null")" }
    return "\(N.marker){\(quote(N.versionKey)):\(N.version),\(body.joined(separator: ","))} \(sentence(for: error))"
  }

  static func sentence(for error: ContractError) -> String {
    let where_ = error.member.map { "\(error.contract).\($0)" } ?? error.contract
    switch error.reason {
    case .noProvider: return S.noProvider(where_)
    case .notProvidedHere: return S.notProvidedHere(where_)
    case let .contractMismatch(bundleHash, binaryHash): return S.contractMismatch(error.contract, bundleHash, binaryHash)
    case .runtimeGone: return S.runtimeGone(where_)
    case .wrongThread: return S.wrongThread(where_)
    case .timedOut: return S.timedOut(where_)
    case let .providerFailed(message): return S.providerFailed(message)
    }
  }

  /// The typed error carried by `text` (any text around the marker is ignored), or nil when `text` has no parsable
  /// marked object. The payload's contract and member win over the ones given; an unknown reason reads as
  /// `providerFailed` with the payload's message, or the text after the object.
  static func parse(_ text: String, contract: String, member: String?) -> ContractError? {
    guard let markerRange = text.range(of: N.marker),
          text[markerRange.upperBound...].first == "{",
          let close = text[markerRange.upperBound...].dropFirst().firstIndex(where: { $0 == "{" || $0 == "}" }),
          text[close] == "}" else { return nil }
    let object = text[markerRange.upperBound...close]
    guard let payload = (try? JSONSerialization.jsonObject(with: Data(object.utf8))) as? [String: Any] else { return nil }
    let string = { (key: String) in payload[key] as? String }
    let after = String(text[text.index(after: close)...]).trimmingCharacters(in: .whitespacesAndNewlines)
    let reason: ContractError.Reason
    switch string(N.reasonKey) {
    case R.noProvider: reason = .noProvider
    case R.notProvidedHere: reason = .notProvidedHere(id: string(N.idKey) ?? "")
    case R.contractMismatch: reason = .contractMismatch(bundleHash: string(N.bundleHashKey) ?? "?", binaryHash: string(N.binaryHashKey) ?? "?")
    case R.runtimeGone: reason = .runtimeGone
    case R.wrongThread: reason = .wrongThread
    case R.timedOut: reason = .timedOut
    default: reason = .providerFailed(message: string(N.messageKey) ?? after)
    }
    let payloadMember: String? = payload[N.memberKey] is NSNull ? nil : string(N.memberKey)
    let hasMember = payload[N.memberKey] != nil
    return ContractError(contract: string(N.contractKey) ?? contract, member: hasMember ? payloadMember : member, reason: reason)
  }

  private static func reasonValue(_ reason: ContractError.Reason) -> String {
    switch reason {
    case .noProvider: R.noProvider
    case .notProvidedHere: R.notProvidedHere
    case .contractMismatch: R.contractMismatch
    case .runtimeGone: R.runtimeGone
    case .wrongThread: R.wrongThread
    case .timedOut: R.timedOut
    case .providerFailed: R.providerFailed
    }
  }

  /// A JSON string literal; braces escaped so the object stays flat for `\{[^{}]*\}`.
  private static func quote(_ value: String) -> String {
    var out = "\""
    for scalar in value.unicodeScalars {
      switch scalar {
      case "\"": out += "\\\""
      case "\\": out += "\\\\"
      case "\n": out += "\\n"
      case "\r": out += "\\r"
      case "\t": out += "\\t"
      case "{": out += "\\u007b"
      case "}": out += "\\u007d"
      case _ where scalar.value < 0x20: out += String(format: "\\u%04x", scalar.value)
      default: out.unicodeScalars.append(scalar)
      }
    }
    return out + "\""
  }
}
