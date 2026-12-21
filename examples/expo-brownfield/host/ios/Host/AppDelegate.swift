import ContractsExpoLib
import UIKit

/// A native app that knows the Expo app only as a framework: it has no JavaScript, no Pods and no Metro.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    ReactNativeHostManager.shared.initialize()
    return true
  }
}
