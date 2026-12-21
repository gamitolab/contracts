import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// The generated adapters' entry check.
@MainActor
final class AdapterThreadTests: XCTestCase {
  /// JavaScript that never connected a thread of its own is on main; from anywhere else an entry is refused.
  func test_T2_entries_offTheMainThread_throwWrongThread_andOnItPass() async throws {
    let env = Env()
    let provision = try env.react("r", scope: nil)
    XCTAssertEqual(try ContractCore.fromJS(Greeter.self, member: "greet") { 1 }, 1)
    let reasons = await Task.detached { () -> [String] in
      var out: [String] = []
      let entries: [() throws -> Void] = [
        { try ContractCore.fromJS(Greeter.self, member: "greet") {} },
        { try ContractCore.sendFromJS(Greeter.self, member: "ping") {} },
        { try ContractCore.withdraw(provision) },
      ]
      for entry in entries {
        do { try entry(); out.append("passed") } catch let error as ContractError { out.append("\(error.contract).\(error.member ?? "-") \(error.reason)") } catch { out.append("other") }
      }
      return out
    }.value
    XCTAssertEqual(reasons, ["Greeter.greet wrongThread", "Greeter.ping wrongThread", "Greeter.withdraw wrongThread"])
  }
}
