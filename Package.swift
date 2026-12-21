// swift-tools-version: 6.4

import Foundation
import PackageDescription

// The Nitro module of @gamitolab/contracts, laid out like the base's manifest.
//
// - `NitroContracts` is the facade the app imports: pure Swift, Swift 6, no Nitro and no C++ interop
//  . It holds the fixed runtime (`ios/Sources`, also built alone by `ios/Package.swift` for `swift test`),
//   the binding to the base and the explicit form on the base's hosts (`ios/Base`; it imports the base's pure
//   Swift facade `NitroBrownfield`) and the generated per-contract facade (`generated/swift/facade`, written by
//   `contracts generate`).
// - `NitroContractsCore` (the module name of `nitro.json`) is the core: nitrogen's Swift output, the
//   generated adapters (`generated/swift/core`) and the fixed Nitro-bound pieces (`ios/Core`). It reaches the
//   facade's `package` symbols, so both live in this one package.
// The module name below is `NITRO_MODULE.appleModule` in src/generator/emit/names.ts.
let name = "NitroContractsCore"
let facade = "NitroContracts"
let generated = "nitrogen/generated"
let nitroDependencies: [Target.Dependency] = [
  .product(name: "NitroModules", package: "nitro-core")
]
// The base (nitro-ui-brownfield). `nitro-ui prepare` places each app module in `.nitro/native/app-<module name>`, so
// next to this package the base is `app-nitrobrownfieldcore`; in this repository's packages folder it is
// `nitro-ui-brownfield`. The package identity is the folder name.
let baseDirectory = ["../app-nitrobrownfieldcore", "../nitro-ui-brownfield"].first(where: exists) ?? "../nitro-ui-brownfield"
let baseIdentity = String(baseDirectory.dropFirst(3)).lowercased()
let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  .disableWarning("nullability-extension"),
]
// The package ships no contract code. Until `contracts generate` has written the app's Swift facade,
// the package holds the facade alone plus `ios/NotGenerated`, whose `#error` names the command; the nitrogen targets
// are left out, since their folders do not exist yet and SwiftPM would stop on them with a message of its own.
let contractsGenerated = hasSwiftFiles("generated/swift/facade")
let facadeSources = ["ios/Sources/NitroContracts", "ios/Base"]
  + (contractsGenerated ? ["generated/swift/facade"] : ["ios/NotGenerated"])
let swiftSources = ["ios/Core", "generated/swift/core", "\(generated)/apple/swift"].filter(exists)
let bridgeSources = [
  "c++", "\(name)-Swift-Cxx-Bridge.cpp", "\(name)Autolinking.cpp", "\(name)Autolinking.mm",
]
let cxxSources = ["\(generated)/shared/c++"]

let facadeTarget: Target = .target(
  name: facade,
  dependencies: [.product(name: "NitroBrownfieldCore", package: baseIdentity)],
  path: ".",
  exclude: excludes(in: ".", keeping: facadeSources),
  sources: facadeSources,
  swiftSettings: [.swiftLanguageMode(.v6)]
)

let package = Package(
  name: name,
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [
    // Source consumers (the generated NitroUIApp package) link this product by the module name of nitro.json; the
    // app imports only the facade.
    .library(name: name, targets: contractsGenerated ? [facade, "\(name)Cxx", name, "\(name)SwiftBridge"] : [facade])
  ],
  dependencies: [
    .package(path: "../nitro-core"),
    .package(path: baseDirectory),
  ],
  targets: !contractsGenerated ? [facadeTarget] : [
    facadeTarget,
    .target(
      name: "\(name)Cxx",
      dependencies: nitroDependencies,
      path: ".",
      exclude: excludes(in: ".", keeping: cxxSources),
      sources: cxxSources,
      publicHeadersPath: "\(generated)/shared/c++/include",
      cxxSettings: cxxSettings
    ),
    .target(
      name: "\(name)AppleCxx",
      dependencies: [.target(name: "\(name)Cxx")] + nitroDependencies,
      path: "\(generated)/apple/\(name)AppleCxx",
      cxxSettings: cxxSettings
    ),
    .target(
      name: name,
      dependencies: [.target(name: facade), .target(name: "\(name)AppleCxx")] + nitroDependencies,
      path: ".",
      exclude: excludes(in: ".", keeping: swiftSources),
      sources: swiftSources,
      cxxSettings: cxxSettings,
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
        .unsafeFlags([
          "-Xfrontend", "-clang-header-expose-module",
          "-Xfrontend", "NitroModules=NitroModules-Swift.h",
        ]),
      ]
    ),
    .target(
      name: "\(name)SwiftBridge",
      dependencies: [.target(name: name), .target(name: "\(name)AppleCxx")] + nitroDependencies,
      path: "\(generated)/apple",
      exclude: excludes(in: "\(generated)/apple", keeping: bridgeSources) + ["c++/include"],
      sources: bridgeSources,
      publicHeadersPath: "c++/include",
      cxxSettings: cxxSettings + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)

/// Whether `path` holds at least one `.swift` file, at any depth.
func hasSwiftFiles(_ path: String) -> Bool {
  let root = URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path)
  guard let files = FileManager.default.enumerator(atPath: root.path) else { return false }
  return files.contains { ($0 as? String)?.hasSuffix(".swift") == true }
}

func exists(_ path: String) -> Bool {
  FileManager.default.fileExists(
    atPath: URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path).path
  )
}

/// Every entry under `path` that is not one of `sources` or a parent of one (copied from the base's manifest).
func excludes(in path: String, keeping sources: [String]) -> [String] {
  var parents: Set<String> = [""]
  for source in sources {
    var components = source.split(separator: "/").dropLast()
    while !components.isEmpty {
      parents.insert(components.joined(separator: "/"))
      components = components.dropLast()
    }
  }
  let root = URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path)
  return parents.sorted().flatMap { parent in
    let entries =
      (try? FileManager.default.contentsOfDirectory(
        atPath: root.appendingPathComponent(parent).path)) ?? []
    return entries.sorted().compactMap { entry in
      let entryPath = parent.isEmpty ? entry : "\(parent)/\(entry)"
      return entry.hasPrefix(".") || sources.contains(entryPath) || parents.contains(entryPath)
        ? nil : entryPath
    }
  }
}
