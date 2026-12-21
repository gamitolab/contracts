require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# React Native's CLI needs a podspec to see an iOS library. With Swift Package Manager, Package.swift builds it.
Pod::Spec.new do |s|
  s.name = "NitroContracts"
  s.version = package["version"]
  s.summary = package["description"]
  s.homepage = package["homepage"]
  s.license = package["license"]
  s.authors = package["author"]
  s.source = { :git => "https://github.com/gamitolab/contracts.git", :tag => "v#{s.version}" }
  s.ios.deployment_target = "16.0"
  s.swift_version = "6.0"
  s.source_files = "ios/Sources/**/*.swift", "ios/ReactNative/**/*.{h,mm}"
  s.pod_target_xcconfig = { "DEFINES_MODULE" => "YES", "CLANG_CXX_LANGUAGE_STANDARD" => "c++20" }
  install_modules_dependencies(s)
end
