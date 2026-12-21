@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

/**
 * What the code that hosts React tells the library. Every call is optional: a surface nobody reports on counts as
 * active, and a new JavaScript runtime ends the one before it by itself. Main thread only.
 *
 * A surface is one place where React renders: a screen, a tab, a card inside a native list. Its id is the one its
 * React code provides under (`<ContractSurface id>` in JavaScript). On React Native the library reports the surfaces
 * of the app by itself.
 */
object ContractIntegration {
  /**
   * The user sees the surface now, or stops seeing it. Of the active surfaces that provide a contract, the one
   * reported active last answers; report it again when it comes back to the front.
   */
  fun setSurface(id: String, isActive: Boolean) = ContractRuntime.onMain("setSurface").setSurface(id, isActive)

  /** The surface is gone for good, and its id with it. */
  fun removeSurface(id: String) = ContractRuntime.onMain("removeSurface").removeSurface(id)

  /**
   * The JavaScript runtime is about to be destroyed. Calls that wait for React fail with `RuntimeGone` now, instead of
   * when the next runtime starts. Any thread.
   */
  fun runtimeWillEnd() {
    JSRuntime.current?.end()
  }
}
