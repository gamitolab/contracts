import AppContracts
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import UIKit

/// A native app that shows React Native in some of its screens.
class SceneDelegate: RCTDefaultReactNativeFactoryDelegate, UIWindowSceneDelegate {
  var window: UIWindow?
  private var factory: RCTReactNativeFactory?
  private var checks: Checks?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    dependencyProvider = RCTAppDependencyProvider()
    let factory = RCTReactNativeFactory(delegate: self)
    self.factory = factory

    let navigation = UINavigationController()
    let screen = { (label: String, runChecks: Bool) in
      ReactScreen(label: label, view: factory.rootViewFactory.view(withModuleName: "Screen", initialProperties: ["label": label, "runChecks": runChecks]))
    }
    checks = Checks(navigation: navigation, screen: { screen($0, false) })
    navigation.viewControllers = [screen("A", true)]

    window = UIWindow(windowScene: scene)
    window?.rootViewController = navigation
    window?.makeKeyAndVisible()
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
  private let reactView: UIView

  init(label: String, view: UIView) {
    reactView = view
    super.init(nibName: nil, bundle: nil)
    title = "Screen \(label)"
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func loadView() { view = reactView }
}
