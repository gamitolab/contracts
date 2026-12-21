import Foundation
import XCTest
@_spi(Generated) @testable import NitroContracts

/// One refused line per (contract, scope).
@MainActor
final class RefusedLineTests: XCTestCase {
  func test_L1_aRefusedProvideReplacesTheRefusedLineOfTheSameScope() throws {
    let env = Env()
    for _ in 0..<3 {
      _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: "S1", enabled: true)
    }
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: "S2", enabled: true)
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: nil, enabled: true)
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: nil, enabled: true)
    let refused = env.runtime.lines.filter { !$0.isProvided }.map { $0.scope ?? "module" }
    XCTAssertEqual(refused.sorted(), ["S1", "S2", "module"])
    XCTAssertReason(try env.named("S1").greet(name: "x"), .contractMismatch(bundleHash: "old", binaryHash: Greeter.hash))
  }
}
