// swift-tools-version: 6.2
import Foundation
import PackageDescription

// The runtime is pure Swift and depends on nothing. In a React Native app this package also builds the small module
// that follows the app's root views.
let here = URL(fileURLWithPath: Context.packageDirectory)
let reactNative = FileManager.default.fileExists(atPath: here.deletingLastPathComponent().appendingPathComponent("NitroModules").path)
let react = "NitroContractsReactNative"

let package = Package(
  name: "NitroContracts",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [.library(name: "NitroContracts", targets: ["NitroContracts"] + (reactNative ? [react] : []))],
  dependencies: reactNative
    ? [
      .package(name: "ReactNative", path: "../../../../xcframeworks"),
      .package(name: "React-GeneratedCode", path: "../../../ios"),
    ]
    : [],
  targets: [
    .target(name: "NitroContracts", path: "ios/Sources/NitroContracts", swiftSettings: [.swiftLanguageMode(.v6)])
  ]
    + (reactNative
      ? [
        .target(
          name: react,
          dependencies: [
            "NitroContracts",
            .product(name: "ReactHeaders", package: "ReactNative"),
            .product(name: "ReactNativeHeaders", package: "ReactNative"),
            .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
            .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
          ],
          path: "ios/ReactNative",
          publicHeadersPath: "include",
          cxxSettings: [
            .define("DEBUG", .when(configuration: .debug)),
            .define("NDEBUG", .when(configuration: .release)),
            .define("RCT_NEW_ARCH_ENABLED", to: "1"),
          ]
        )
      ] : []),
  cxxLanguageStandard: .cxx20
)
