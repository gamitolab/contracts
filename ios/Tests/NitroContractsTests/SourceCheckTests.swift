import Foundation
import XCTest

/// Checks over source files: no Nitro type in the app-facing API, and the generator's golden facade files against this runtime.
final class SourceCheckTests: XCTestCase {
  private static let iosRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  private static let sources = iosRoot.appendingPathComponent("Sources/NitroContracts")
  private static let goldens = iosRoot.deletingLastPathComponent().appendingPathComponent("test/fixtures/golden")

  private func swiftFiles(in directory: URL) throws -> [URL] {
    try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "swift" }
      .sorted { $0.path < $1.path }
  }

  /// Every golden set's app-facing Swift files (`test/fixtures/golden/<set>/swift/facade`).
  private func goldenFacadeSets() throws -> [(String, [URL])] {
    try FileManager.default.contentsOfDirectory(atPath: Self.goldens.path).sorted().compactMap { set in
      let facade = Self.goldens.appendingPathComponent("\(set)/swift/facade")
      guard FileManager.default.fileExists(atPath: facade.path) else { return nil }
      return (set, try swiftFiles(in: facade))
    }
  }

  /// The leak pattern: Nitro's own names, any `NitroUI` name (the base's barrier rejects it in a published interface)
  /// and a Nitro core module such as `NitroContractsCore`, but not the facade module itself.
  private static let leakPattern = #"margelo|NitroModules|NitroUI|Nitro[A-Z][a-zA-Z]*Core|HybridObject|AnyMap|Promise<"#

  private func leaks(_ line: String) throws -> Bool {
    let pattern = try NSRegularExpression(pattern: Self.leakPattern)
    return pattern.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) != nil
  }

  func test_leakPattern_catchesCoreAndNitroUINames_notTheFacade() throws {
    XCTAssertTrue(try leaks("import NitroContractsCore"))
    XCTAssertTrue(try leaks("// built on NitroUIRuntime"))
    XCTAssertFalse(try leaks("import NitroContracts"))
  }

  func test_appFacingAPI_hasNoNitroTypes() throws {
    let pattern = try NSRegularExpression(pattern: Self.leakPattern)
    var files = try swiftFiles(in: Self.sources)
    for (_, set) in try goldenFacadeSets() { files += set }
    XCTAssertGreaterThan(files.count, 10)
    var hits: [String] = []
    for file in files {
      let text = try String(contentsOf: file, encoding: .utf8)
      for (number, line) in text.components(separatedBy: "\n").enumerated()
      where pattern.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) != nil {
        hits.append("\(file.lastPathComponent):\(number + 1): \(line)")
      }
    }
    XCTAssertEqual(hits, [])
  }

  func test_goldenFacade_typechecksAgainstRuntime() throws {
    // xcrun on macOS, the swiftc on PATH elsewhere (the Linux toolchain has no xcrun). Without a compiler the test
    // skips on a developer machine and fails in CI, where it must run.
    let swiftc: [String]
    if Self.run(["xcrun", "--find", "swiftc"]).status == 0 {
      swiftc = ["xcrun", "swiftc"]
    } else if Self.run(["swiftc", "--version"]).status == 0 {
      swiftc = ["swiftc"]
    } else if ProcessInfo.processInfo.environment["CI"] != nil {
      return XCTFail("swiftc not found; CI must type-check the golden facades")
    } else {
      throw XCTSkip("swiftc not found")
    }
    let runtime = try swiftFiles(in: Self.sources).map(\.path)
    let sets = try goldenFacadeSets()
    XCTAssertGreaterThanOrEqual(sets.count, 4)
    // The runtime as its own module, as an app has it; the generated code only sees what is public.
    let modules = FileManager.default.temporaryDirectory.appendingPathComponent("contracts-modules-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: modules, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: modules) }
    let built = Self.run(swiftc + ["-emit-module", "-swift-version", "6", "-module-name", "NitroContracts",
      "-emit-module-path", modules.appendingPathComponent("NitroContracts.swiftmodule").path] + runtime)
    XCTAssertEqual(built.status, 0, built.output)
    for (name, files) in sets {
      let result = Self.run(swiftc + ["-typecheck", "-swift-version", "6", "-package-name", "app",
        "-module-name", "AppContracts", "-I", modules.path] + files.map(\.path))
      XCTAssertEqual(result.status, 0, "golden set \(name):\n\(result.output)")
    }
  }

  private static func run(_ arguments: [String]) -> (status: Int32, output: String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = arguments
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    do { try process.run() } catch { return (-1, "\(error)") }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: data, as: UTF8.self))
  }
}
