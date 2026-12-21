// swift-tools-version: 6.4
// The fixed iOS runtime core of @gamitolab/contracts. Pure Swift: no Nitro, no base, no UIKit, so
// `swift test` runs on macOS. The package that joins it to the Nitro core module is `../Package.swift`.
import PackageDescription

let package = Package(
  name: "NitroContracts",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [
    .library(name: "NitroContracts", targets: ["NitroContracts"]),
  ],
  targets: [
    .target(
      name: "NitroContracts",
      path: "Sources/NitroContracts",
      swiftSettings: [.swiftLanguageMode(.v6)]
    ),
    .testTarget(
      name: "NitroContractsTests",
      dependencies: ["NitroContracts"],
      path: "Tests/NitroContractsTests",
      swiftSettings: [.swiftLanguageMode(.v6)]
    ),
  ]
)
