import AppContracts
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit

/// A native app that shows React Native in some of its screens.
class SceneDelegate: RCTDefaultReactNativeFactoryDelegate, UIWindowSceneDelegate, Host {
  var window: UIWindow?
  private let navigation = UINavigationController()
  private var factory: RCTReactNativeFactory?
  private var checks: Checks?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    dependencyProvider = RCTAppDependencyProvider()
    factory = RCTReactNativeFactory(delegate: self)
    checks = Checks(host: self)
    push("A", runChecks: true)
    window = UIWindow(windowScene: scene)
    window?.rootViewController = navigation
    window?.makeKeyAndVisible()
  }

  private func push(_ screen: String, runChecks: Bool) {
    guard let factory else { return }
    let view = factory.rootViewFactory.view(withModuleName: "Screen", initialProperties: ["label": screen, "runChecks": runChecks])
    navigation.pushViewController(ReactScreen(label: screen, view: view), animated: false)
  }

  func show(_ screen: String) { push(screen, runChecks: false) }
  func showNativeScreen() { navigation.pushViewController(UIViewController(), animated: false) }
  func back() { navigation.popViewController(animated: false) }
  func reload() { RCTTriggerReloadCommandListeners("contracts example") }

  func surface(of screen: String) -> String? {
    navigation.viewControllers.first { ($0 as? ReactScreen)?.label == screen }?.view.contractSurfaceId
  }

  override func bundleURL() -> URL? {
    #if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}

final class ReactScreen: UIViewController {
  let label: String
  private let reactView: UIView

  init(label: String, view: UIView) {
    self.label = label
    reactView = view
    super.init(nibName: nil, bundle: nil)
    title = "Screen \(label)"
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func loadView() { view = reactView }
}
