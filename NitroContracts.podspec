require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# CocoaPods builds the library from this. With Swift Package Manager, React Native's CLI only looks for it, and
# Package.swift builds it.
Pod::Spec.new do |s|
  s.name = "NitroContracts"
  s.version = package["version"]
  s.summary = package["description"]
  s.homepage = package["homepage"]
  s.license = package["license"]
  s.authors = package["author"]
  s.source = { :git => "https://github.com/gamitolab/contracts.git", :tag => "v#{s.version}" }
  s.ios.deployment_target = "15.1"
  s.swift_version = "6.0"
  s.source_files = "ios/Sources/**/*.swift", "ios/ReactNative/**/*.{h,mm}"
  s.pod_target_xcconfig = {
    "DEFINES_MODULE" => "YES",
    "CLANG_CXX_LANGUAGE_STANDARD" => "c++20",
    # What a native app that gets this inside a framework needs to import it (`contracts frameworks`).
    "BUILD_LIBRARY_FOR_DISTRIBUTION" => "YES",
    "SWIFT_EMIT_MODULE_INTERFACE" => "YES",
  }
  install_modules_dependencies(s)
end
