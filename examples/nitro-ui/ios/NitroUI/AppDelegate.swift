import AppContracts
import NitroUIApp
import NitroUIDev
import NitroUIRuntime
import UIKit

/// A Nitro UI app whose native half opens the screens and reports which one the user sees.
@main
final class AppDelegate: NitroUIAppDelegate, Host {
  private final class OpenScreens: ScreensProvider {
    let stack = ProvidedValue<[String]>(["A"])
  }

  private let screens = OpenScreens()
  private var checks: Checks?

  override var runtimeModules: [RuntimeModule] { .app + .installed }

  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    registerDevLoader()
    Contracts.provide(Screens.self, screens)
    checks = Checks(host: self)
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func show(_ screen: String) {
    screens.stack.set(screens.stack.value + [screen])
    report(visible: screen)
  }

  func showNativeScreen() { report(visible: nil) }

  func back() {
    if screens.stack.value.count > 1, let top = screens.stack.value.last {
      screens.stack.set(screens.stack.value.dropLast())
      ContractIntegration.removeSurface(top)
    }
    report(visible: screens.stack.value.last)
  }

  func surface(of screen: String) -> String? { screen }

  func reload() { try? Contracts.consume(Framework.self).reload() }

  private func report(visible: String?) {
    for screen in screens.stack.value { ContractIntegration.setSurface(screen, isActive: screen == visible) }
  }
}
