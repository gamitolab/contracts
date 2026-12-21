/// What the code that hosts React tells the library. Every call is optional: a surface nobody reports on counts as
/// active, and a new JavaScript runtime ends the one before it by itself.
///
/// A surface is one place where React renders: a screen, a tab, a card inside a native list. Its id is the one its
/// React code provides under (`<ContractSurface id>` in JavaScript). On React Native the library reports the surfaces
/// of the app by itself.
@MainActor
public enum ContractIntegration {
  /// The user sees the surface now, or stops seeing it. Of the active surfaces that provide a contract, the one
  /// reported active last answers; report it again when it comes back to the front.
  public static func setSurface(_ id: String, isActive: Bool) {
    ContractRuntime.shared.setSurface(id, isActive: isActive)
  }

  /// The surface is gone for good, and its id with it.
  public static func removeSurface(_ id: String) {
    ContractRuntime.shared.removeSurface(id)
  }

  /// The JavaScript runtime is about to be destroyed. Calls that wait for React fail with `.runtimeGone` now, instead
  /// of when the next runtime starts.
  public static func runtimeWillEnd() {
    JSRuntime.current?.end()
  }
}
