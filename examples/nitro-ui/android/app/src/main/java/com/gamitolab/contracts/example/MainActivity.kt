package com.gamitolab.contracts.example

import android.os.Bundle
import androidx.lifecycle.lifecycleScope
import appcontracts.Framework
import appcontracts.Screens
import appcontracts.ScreensProvider
import com.gamitolab.contracts.ContractIntegration
import com.gamitolab.contracts.Contracts
import com.gamitolab.contracts.ProvidedValue
import com.margelo.nitroui.runtime.NitroActivity

/** A Nitro UI app whose native half opens the screens and reports which one the user sees. */
class MainActivity : NitroActivity(), Host {
  private object OpenScreens : ScreensProvider {
    override val stack = ProvidedValue(listOf("A"))
  }

  private lateinit var checks: Checks

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    Contracts.provide(Screens, OpenScreens)
    checks = Checks(lifecycleScope, this)
  }

  override fun show(screen: String) {
    OpenScreens.stack.set(OpenScreens.stack.value + screen)
    report(screen)
  }

  override fun showNativeScreen() = report(null)

  override fun back() {
    val stack = OpenScreens.stack.value
    if (stack.size > 1) {
      OpenScreens.stack.set(stack.dropLast(1))
      ContractIntegration.removeSurface(stack.last())
    }
    report(OpenScreens.stack.value.last())
  }

  override fun surfaceOf(screen: String) = screen

  override fun reload() = Contracts.consume(Framework).reload()

  private fun report(visible: String?) {
    for (screen in OpenScreens.stack.value) ContractIntegration.setSurface(screen, isActive = screen == visible)
  }
}
