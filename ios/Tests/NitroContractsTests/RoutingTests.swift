import XCTest
@_spi(Generated) @testable import NitroContracts

/// The four resolution rules (`ContractRuntime.resolve`; `ruleN` in a test name is resolution rule N), provider
/// changes and handles.
@MainActor
final class RoutingTests: XCTestCase {
  func test_rule1_usesNamedSurfacesEnabledLine() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: true)
    XCTAssertEqual(try env.named("S1").greet(name: "x"), "react:s1")
  }

  func test_rule1_failsNotProvidedHere_andCallsNobody() throws {
    let env = Env()
    try env.react("s2", scope: "S2")
    env.host("h")
    env.activity.set("S2", active: true)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .notProvidedHere(id: "S1"))
    XCTAssertEqual(env.log, [])
  }

  func test_rule1_ignoresActivity() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    env.activity.set("S1", active: false)
    XCTAssertEqual(try env.named("S1").greet(name: "x"), "react:s1")
  }

  func test_rule1_ignoresDisabledLine() throws {
    let env = Env()
    try env.react("s1", scope: "S1", enabled: false)
    env.activity.set("S1", active: true)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .notProvidedHere(id: "S1"))
    XCTAssertEqual(env.log, [])
  }

  func test_rule2_latestActivatedActiveSurfaceWins() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s2")
  }

  func test_rule2_twoActive_contractOnlyInOlder() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
  }

  func test_rule2_skipsInactiveAndDisabled() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    try env.react("s3", scope: "S3", enabled: false)
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: false)
    env.activity.set("S3", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
  }

  func test_rule2_sameSurfaceTie_latestLine() throws {
    let env = Env()
    try env.react("first", scope: "S1")
    try env.react("second", scope: "S1")
    env.activity.set("S1", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:second")
    XCTAssertEqual(try env.named("S1").greet(name: "x"), "react:second")
  }

  func test_rule2_followsChangingActivationOrder() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s2")
    env.activity.set("S1", active: true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
    env.activity.set("S1", active: false)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s2")
  }

  func test_rule2_aSurfaceNobodyReportsOn_isActive_andYieldsToAReportedOne() throws {
    let env = Env()
    env.host("h")
    try env.react("silent", scope: "S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:silent")
    try env.react("reported", scope: "S2")
    env.activity.set("S2", active: true)
    try env.react("silent-later", scope: "S3")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:reported")
  }

  func test_removedSurface_countsAsNeverReported() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    env.activity.set("S1", active: false)
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    ContractIntegration.removeSurface("S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
  }

  func test_rule3_moduleLevelWhenNoActiveSurfaceProvides() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    env.activity.set("S1", active: false)
    env.host("h")
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
  }

  func test_rule3_transitionWindow() throws {
    let env = Env()
    try env.react("outgoing", scope: "S1")
    try env.react("incoming", scope: "S2")
    try env.react("module", scope: nil)
    env.activity.set("S1", active: true)
    env.activity.set("S1", active: false)  // viewWillDisappear
    env.activity.set("S2", active: false)  // viewDidAppear not yet
    XCTAssertEqual(try env.any.greet(name: "x"), "react:module")
  }

  func test_rule3_latestModuleLine() throws {
    let env = Env()
    env.host("h1")
    try env.react("module", scope: nil)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:module")
    env.host("h2")
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h2")
  }

  func test_rule4_noProvider() {
    let env = Env()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    XCTAssertEqual(env.log, [])
  }

  func test_rule4_refusedLineGivesContractMismatch() {
    let env = Env()
    XCTAssertThrowsError(try ContractCore.provideFromJS(Greeter.self, bundleHash: "bundle-old", functions: reactFunctions("old"), scope: nil, enabled: true))
    XCTAssertReason(try env.any.greet(name: "x"), .contractMismatch(bundleHash: "bundle-old", binaryHash: Greeter.hash))
    XCTAssertEqual(env.log, [])
  }

  func test_resolution_runsNoProviderCode() throws {
    let env = Env()
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    try env.react("module", scope: nil)
    env.host("h")
    env.activity.set("S1", active: true)
    env.activity.set("S2", active: true)
    XCTAssertNotNil(env.runtime.resolve(Greeter.name, .anyProvider).line)
    XCTAssertNotNil(env.runtime.resolve(Greeter.name, .named("S1")).line)
    XCTAssertEqual(env.log, [])
    _ = try env.any.greet(name: "x")
    XCTAssertEqual(env.log, ["react:s2:greet"])
  }

  func test_hostProvide_replacesPreviousHostLine() throws {
    let env = Env()
    env.host("h1")
    env.host("h2")
    XCTAssertEqual(env.runtime.lines.filter { $0.contract == Greeter.name }.count, 1)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h2")
  }

  func test_provision_withdraw_removesLine() throws {
    let env = Env()
    let (provision, _) = env.host("h")
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
    provision.withdraw()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    let react = try env.react("r", scope: nil)
    react.withdraw()
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
  }

  func test_reference_followsReplacement() throws {
    let env = Env()
    let consumer = env.any
    env.host("h1")
    XCTAssertEqual(try consumer.greet(name: "x"), "host:h1")
    env.host("h2")
    XCTAssertEqual(try consumer.greet(name: "x"), "host:h2")
  }

  func test_explicitReference_followsNewLineInSameSurface() throws {
    let env = Env()
    let first = try env.react("a", scope: "S1")
    let consumer = env.named("S1")
    XCTAssertEqual(try consumer.greet(name: "x"), "react:a")
    first.withdraw()
    try env.react("b", scope: "S1")
    XCTAssertEqual(try consumer.greet(name: "x"), "react:b")
  }

  func test_setEnabled_togglesLine() throws {
    let env = Env()
    let provision = try env.react("s1", scope: "S1")
    env.activity.set("S1", active: true)
    provision.setEnabled(false)
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .notProvidedHere(id: "S1"))
    provision.setEnabled(true)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
  }

  func test_explicitForm_usesNamedTarget() {
    _ = Env()
    XCTAssertEqual(Contracts.consume(Greeter.self, surface: "S9").target, .named("S9"))
    XCTAssertEqual(Contracts.consume(Greeter.self).target, .anyProvider)
  }

  func test_promiseCall_noProvider_throwsFromAsync() async {
    let env = Env()
    let reason = await reasonOf { _ = try await env.any.fetch() }
    XCTAssertEqual(reason, .noProvider)
  }

  func test_promiseCall_routesToReactAndHost() async throws {
    let env = Env()
    env.host("h")
    let fromHost = try await env.any.fetch()
    XCTAssertEqual(fromHost, 1)
    try env.react("s1", scope: "S1")
    env.activity.set("S1", active: true)
    let fromReact = try await env.any.fetch()
    XCTAssertEqual(fromReact, 2)
    XCTAssertEqual(env.log, ["host:h:fetch", "react:s1:fetch"])
  }
}
