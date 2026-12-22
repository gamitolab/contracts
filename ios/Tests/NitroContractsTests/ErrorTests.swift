import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// The typed error, the marked-JSON wire convention in both directions and the hash check
/// points.
/// The JSON escapes of the two braces, written so no tool rewrites them into braces.
private let escapedOpen = "\\" + "u007b"
private let escapedClose = "\\" + "u007d"

@MainActor
final class ErrorTests: XCTestCase {
  // MARK: Wire

  func test_wire_producer_matchesJSShape() {
    let mismatch = ContractError(contract: "Shop", member: nil, reason: .contractMismatch(bundleHash: "436bfe58", binaryHash: "74fafb97"))
    XCTAssertEqual(
      mismatch.description,
      #"contracts-failure{"v":1,"reason":"contract-mismatch","contract":"Shop","member":null,"bundleHash":"436bfe58","binaryHash":"74fafb97"} Contract Shop does not match: bundle 436bfe58, binary 74fafb97. Rebuild the one that is out of date."#
    )
    let failed = ContractError(contract: "Shop", member: "translate", reason: .providerFailed(message: "boom"))
    XCTAssertEqual(
      failed.description,
      #"contracts-failure{"v":1,"reason":"provider-failed","contract":"Shop","member":"translate","message":"boom"} boom"#
    )
    let here = ContractError(contract: "BackHandler", member: "handleBack", reason: .notProvidedHere(id: "S1"))
    XCTAssertEqual(
      here.description,
      #"contracts-failure{"v":1,"reason":"not-provided-here","contract":"BackHandler","member":"handleBack","id":"S1"} The addressed screen does not provide BackHandler.handleBack."#
    )
    XCTAssertEqual(String(describing: ContractError(contract: "Orders", member: "showOrder", reason: .noProvider)),
      #"contracts-failure{"v":1,"reason":"no-provider","contract":"Orders","member":"showOrder"} Nobody provides Orders.showOrder."#)
  }

  func test_wire_producer_escapesBraces() throws {
    let message = "bad {x} \"q\" \\ end\nline2"
    let text = ContractError(contract: "C", member: "m", reason: .providerFailed(message: message)).description
    XCTAssertTrue(text.contains(escapedOpen + "x" + escapedClose))
    let regex = try NSRegularExpression(pattern: #"contracts-failure(\{[^{}]*\})"#)
    let match = try XCTUnwrap(regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)))
    let object = String(text[Range(match.range(at: 1), in: text)!])
    XCTAssertFalse(object.contains("{x}"))
    XCTAssertTrue(text.hasSuffix("} " + message))
    let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(object.utf8)) as? [String: Any])
    XCTAssertEqual(json["message"] as? String, message)
    XCTAssertEqual(json["v"] as? Int, 1)
  }

  func test_wire_parser_readsJSProviderFailure_withSurroundingText() {
    // The shape JS produces (src/runtime/errors.ts `providerFailure`), with a Nitro member prefix and a JS stack.
    let text = #"greet: contracts-failure{"v":1,"reason":"provider-failed","contract":"Greeter","member":"greet","message":"JS said "# + escapedOpen + "no" + escapedClose + #""} JS said {no}"# + "\n    at greet (index.bundle:1:2)"
    let error = Wire.parse(text, contract: "Other", member: "other")
    XCTAssertEqual(error, ContractError(contract: "Greeter", member: "greet", reason: .providerFailed(message: "JS said {no}")))
  }

  func test_wire_parser_noMarker_wholeTextIsMessage() {
    XCTAssertNil(Wire.parse("TypeError: undefined is not a function", contract: "Greeter", member: "greet"))
    let error = ContractCore.providerFailed(Greeter.self, member: "greet", FakeNitroError(description: "TypeError: undefined is not a function")) as? ContractError
    XCTAssertEqual(error, ContractError(contract: "Greeter", member: "greet", reason: .providerFailed(message: "TypeError: undefined is not a function")))
  }

  func test_wire_roundTrip_allReasons() {
    let reasons: [ContractError.Reason] = [
      .noProvider, .notProvidedHere(id: "S{1}"), .contractMismatch(bundleHash: "a", binaryHash: "b"),
      .runtimeGone, .wrongThread, .providerFailed(message: "x \"y\" {z}"),
    ]
    for reason in reasons {
      for member in [nil, "m"] as [String?] {
        let error = ContractError(contract: "C", member: member, reason: reason)
        XCTAssertEqual(Wire.parse("prefix: " + error.description + "\nstack", contract: "?", member: "?"), error)
      }
    }
  }

  func test_providerFailed_fromJSMarkedError() throws {
    let text = #"contracts-failure{"v":1,"reason":"provider-failed","contract":"Greeter","member":"greet","message":"nope"} nope"#
    let env = Env()
    let functions = reactFunctions("r", failWith: text)
    _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: functions, scope: nil, enabled: true)
    XCTAssertReason(try env.any.greet(name: "x"), .providerFailed(message: "nope"))
    let direct = ContractCore.providerFailed(Greeter.self, member: "fetch", FakeNitroError(description: "fetch: " + text)) as? ContractError
    XCTAssertEqual(direct, ContractError(contract: "Greeter", member: "greet", reason: .providerFailed(message: "nope")))
  }

  /// JavaScript's collector takes a promise that nothing can settle any more, and each Nitro line ends the wait in words
  /// of its own.
  func test_providerFailed_aPromiseReactDropped_saysSo() {
    let reason = { (text: String) in
      (ContractCore.providerFailed(Greeter.self, member: "fetch", FakeNitroError(description: text)) as? ContractError)?.reason
    }
    let dropped = ContractError.Reason.providerFailed(message: "React dropped the promise without an answer.")
    XCTAssertEqual(reason("Timeouted! margelo::nitro::Promise<std::string> was destroyed in native."), dropped)
    XCTAssertEqual(reason("Timeouted! Promise<void> was destroyed in native."), dropped)
    XCTAssertEqual(reason("Timeouted: Promise<std::string> was destroyed!"), dropped)
    XCTAssertEqual(reason("The Promise<void> was destroyed"), .providerFailed(message: "The Promise<void> was destroyed"))
  }

  func test_wire_parser_readsRecordedBridgeShapes() {
    // How a JS throw reaches Swift, as recorded on a device: sync = "<message>\n\nError: <message>\n    at …" (message
    // twice, then the stack); Promise = "Error: <message>". The message starts with the marked object.
    let marked = #"contracts-failure{"v":1,"reason":"provider-failed","contract":"Orders","member":"showOrder","message":"showOrder refused THROW"} showOrder refused THROW"#
    let expected = ContractError(contract: "Orders", member: "showOrder", reason: .providerFailed(message: "showOrder refused THROW"))
    let sync = marked + "\n\nError: " + marked + "\n    at showOrder (<app data>/HostJS/main.js:17359:40)"
    XCTAssertEqual(Wire.parse(sync, contract: "Orders", member: "showOrder"), expected)
    XCTAssertEqual(Wire.parse("Error: " + marked, contract: "Orders", member: "showOrder"), expected)
    // The same shape without a marker: the whole text is the message.
    let legacy = "showOrder refused THROW\n\nError: showOrder refused THROW\n    at showOrder (<app data>/HostJS/main.js:17359:40)"
    let error = ContractCore.providerFailed(OrdersToken.self, member: "showOrder", FakeNitroError(description: legacy)) as? ContractError
    XCTAssertEqual(error, ContractError(contract: "Orders", member: "showOrder", reason: .providerFailed(message: legacy)))
  }

  // MARK: Hash check points

  func test_hash_checkConsume_match_passes() {
    _ = Env()
    XCTAssertNoThrow(try ContractCore.checkConsume(Greeter.self, bundleHash: Greeter.hash))
  }

  func test_hash_checkConsume_mismatch_throwsContractMismatch() {
    _ = Env()
    XCTAssertThrowsError(try ContractCore.checkConsume(Greeter.self, bundleHash: "bundle-old")) { error in
      let error = error as? ContractError
      XCTAssertEqual(error?.reason, .contractMismatch(bundleHash: "bundle-old", binaryHash: Greeter.hash))
      XCTAssertTrue(error?.description.hasPrefix(#"contracts-failure{"v":1,"reason":"contract-mismatch""#) ?? false)
    }
  }

  func test_hash_provideFromJS_mismatch_storesRefusedLine_andThrows() {
    let env = Env()
    XCTAssertThrowsError(try ContractCore.provideFromJS(Greeter.self, bundleHash: "bundle-old", functions: reactFunctions("old"), scope: "S1", enabled: true)) { error in
      XCTAssertEqual((error as? ContractError)?.reason, .contractMismatch(bundleHash: "bundle-old", binaryHash: Greeter.hash))
    }
    env.activity.set("S1", active: true)
    XCTAssertReason(try env.any.greet(name: "x"), .contractMismatch(bundleHash: "bundle-old", binaryHash: Greeter.hash))
    XCTAssertEqual(env.log, [])
  }

  func test_hash_refusedLine_rule1_givesContractMismatch() {
    let env = Env()
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "bundle-old", functions: reactFunctions("old"), scope: "S1", enabled: true)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .contractMismatch(bundleHash: "bundle-old", binaryHash: Greeter.hash))
  }
}

/// A token named like the contract of the recorded messages.
private enum OrdersToken: Contract {
  typealias Provider = Void
  typealias Consumer = Void
  typealias Functions = Void
  static let name = "Orders"
  static let hash = "h"
  static func consumer(_ target: ConsumerTarget) {}
}
