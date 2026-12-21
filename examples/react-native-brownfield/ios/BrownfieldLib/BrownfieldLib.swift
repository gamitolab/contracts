import Foundation
internal import React

// The native app imports this framework alone and gets `ReactNativeBrownfield.shared`.
@_exported import ReactBrownfield

/// Where the framework keeps its JavaScript.
public let ReactNativeBundle = Bundle(for: BundleMarker.self)

private final class BundleMarker {}

/// Starts a new JavaScript runtime in place of the running one.
@MainActor
public func reloadReactNative() { RCTTriggerReloadCommandListeners("contracts example") }
