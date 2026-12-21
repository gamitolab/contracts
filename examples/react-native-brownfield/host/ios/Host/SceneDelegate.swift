import AppContracts
import BrownfieldLib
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
  func reload() { reloadReactNative() }

  func surface(of screen: String) -> String? {
    navigation.viewControllers.lazy.compactMap { $0 as? ReactScreen }.first { $0.label == screen }?.reactView?.contractSurfaceId
  }
}

/// One React Native screen of the framework.
final class ReactScreen: UIViewController {
  let label: String
  private(set) var reactView: UIView?
  private let runChecks: Bool

  init(label: String, runChecks: Bool) {
    self.label = label
    self.runChecks = runChecks
    super.init(nibName: nil, bundle: nil)
    title = "Screen \(label)"
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func loadView() {
    reactView = ReactNativeBrownfield.shared.view(moduleName: "Screen", initialProps: ["label": label, "runChecks": runChecks])
    view = reactView
  }
}
