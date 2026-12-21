import AppContracts
import ContractsExpoLib
import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate, Host {
  var window: UIWindow?
  private let navigation = UINavigationController()
  private var checks: Checks?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    checks = Checks(host: self)
    push("A", runChecks: true)
    window = UIWindow(windowScene: scene)
    window?.rootViewController = navigation
    window?.makeKeyAndVisible()
  }

  private func push(_ screen: String, runChecks: Bool) {
    navigation.pushViewController(ReactScreen(label: screen, runChecks: runChecks), animated: false)
  }

  func show(_ screen: String) { push(screen, runChecks: false) }
  func showNativeScreen() { navigation.pushViewController(UIViewController(), animated: false) }
  func back() { navigation.popViewController(animated: false) }

  /// Expo's host manager starts over with a new instance, so the app opens its screens again.
  func reload() {
    navigation.viewControllers = []
    ReactNativeHostManager.shared.cleanupPreviousInstance()
    ReactNativeHostManager.shared.initializeInstance()
    push("A", runChecks: true)
  }

  func surface(of screen: String) -> String? {
    navigation.viewControllers.lazy.compactMap { $0 as? ReactScreen }.first { $0.label == screen }?.viewIfLoaded?.contractSurfaceId
  }
}

/// One React Native screen of the framework.
final class ReactScreen: UIViewController {
  let label: String
  private let runChecks: Bool

  init(label: String, runChecks: Bool) {
    self.label = label
    self.runChecks = runChecks
    super.init(nibName: nil, bundle: nil)
    title = "Screen \(label)"
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func loadView() {
    do {
      view = try ReactNativeHostManager.shared.loadView(moduleName: "Screen", initialProps: ["label": label, "runChecks": runChecks], launchOptions: nil)
    } catch {
      fatalError("\(error)")
    }
  }
}
