#if canImport(UIKit)
import UIKit

/// The Swift half of the React Native module (`ios/ReactNative/GamitolabContracts.mm`), which finds it by name. An app
/// without React Native never calls it.
@objc(GamitolabContractsReactNativeHost)
final class ReactNativeHost: NSObject {
  /// Before JavaScript says hello.
  @objc static func announceOwnThread() { JSRuntime.announceOwnThread() }

  /// Where JavaScript runs, right after it said hello.
  @objc static func connected() -> NSNumber { NSNumber(value: JSRuntime.caller?.generation ?? 0) }

  /// React Native's own way to wait, from its Objective-C++ side.
  @objc(coordinateWithPark:askMain:)
  static func coordinate(
    park: @escaping (_ arm: @escaping (_ wake: @escaping @Sendable () -> Void) -> Void) -> Void,
    askMain: @escaping (_ work: @escaping @Sendable () -> Void) -> Void
  ) {
    JSRuntime.coordinator = MainCoordinator(park: park, askMain: askMain)
  }

  @objc(ended:) static func ended(_ generation: NSNumber) {
    guard let runtime = JSRuntime.current, runtime.generation == generation.uint64Value else { return }
    runtime.end()
  }

  /// Follows the root view of a surface. `rootView` finds it, on main; React Native may still be creating it.
  @objc(track:rootView:) static func track(_ id: String, rootView: @escaping () -> UIView?) {
    let rootView = UncheckedBox(rootView)
    DispatchQueue.main.async { MainActor.assumeIsolated { attach(id, rootView.value, attempts: 50) } }
  }

  @MainActor
  private static func attach(_ id: String, _ rootView: @escaping () -> UIView?, attempts: Int) {
    if let view = rootView() {
      // A reload follows the same root view again.
      for probe in view.subviews where probe is SurfaceProbe { probe.removeFromSuperview() }
      return view.addSubview(SurfaceProbe(id: id))
    }
    guard attempts > 0 else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { attach(id, rootView, attempts: attempts - 1) }
  }
}

/// An empty view inside a React Native root view. UIKit tells it when the root enters and leaves a window, which is when
/// the user starts and stops seeing the screen: a covered or popped screen leaves its window, a sheet above it does not
/// make it leave.
private final class SurfaceProbe: UIView {
  /// The probe that speaks for each surface. After a reload an old one can go away later than the new one comes.
  private static var current: [String: ObjectIdentifier] = [:]

  let surfaceId: String

  init(id: String) {
    surfaceId = id
    super.init(frame: .zero)
    isHidden = true
    isUserInteractionEnabled = false
    isAccessibilityElement = false
    Self.current[id] = ObjectIdentifier(self)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("not used") }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard Self.current[surfaceId] == ObjectIdentifier(self) else { return }
    ContractIntegration.setSurface(surfaceId, isActive: window != nil)
  }

  deinit {
    let id = surfaceId, me = ObjectIdentifier(self)
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        guard Self.current[id] == me else { return }
        Self.current[id] = nil
        ContractIntegration.removeSurface(id)
      }
    }
  }
}

extension UIView {
  /// The surface of the React Native root view this view is or contains, for `Contracts.consume(_:surface:)`. Nil until
  /// a component in it has used a contract.
  public var contractSurfaceId: String? {
    if let probe = self as? SurfaceProbe { return probe.surfaceId }
    for view in subviews { if let id = view.contractSurfaceId { return id } }
    return nil
  }
}
#endif
