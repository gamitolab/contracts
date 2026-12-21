package com.gamitolab.contracts.example

import android.os.Bundle
import android.view.LayoutInflater
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.gamitolab.contracts.expo.lib.ReactNativeHostManager
import com.gamitolab.contracts.expo.lib.ReactNativeViewFactory
import com.gamitolab.contracts.reactnative.contractSurfaceId

class MainActivity : AppCompatActivity(), Host {
  private lateinit var checks: Checks

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null) // the fragments hold live React roots and are always created again
    setContentView(FrameLayout(this).apply { id = R.id.screens })
    checks = Checks(lifecycleScope, this)
    show("A", runChecks = true)
  }

  private fun show(screen: String, runChecks: Boolean) =
    push(ReactScreen().apply { arguments = bundleOf("label" to screen, "runChecks" to runChecks) }, screen)

  /** The covered screen stays alive, hidden below the new one. */
  private fun push(screen: Fragment, tag: String) {
    val transaction = supportFragmentManager.beginTransaction()
    supportFragmentManager.fragments.lastOrNull()?.let(transaction::hide)
    transaction.add(R.id.screens, screen, tag).addToBackStack(tag).commit()
  }

  override fun show(screen: String) = show(screen, runChecks = false)

  override fun showNativeScreen() = push(Fragment(), "native")

  override fun back() = supportFragmentManager.popBackStack()

  override fun surfaceOf(screen: String) = supportFragmentManager.findFragmentByTag(screen)?.view?.contractSurfaceId

  override fun reload() = ReactNativeHostManager.shared.getReactHost()!!.reload("contracts example").let { }
}

/** One React Native screen of the library. */
class ReactScreen : Fragment() {
  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?) =
    ReactNativeViewFactory.createFrameLayout(requireContext(), requireActivity(), "Screen", requireArguments())
}
