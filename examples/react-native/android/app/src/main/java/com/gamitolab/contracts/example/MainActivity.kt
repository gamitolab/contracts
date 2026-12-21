package com.gamitolab.contracts.example

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.facebook.react.ReactApplication
import com.facebook.react.interfaces.fabric.ReactSurface
import com.facebook.react.modules.core.DefaultHardwareBackBtnHandler
import com.gamitolab.contracts.reactnative.contractSurfaceId

/** A native app that shows React Native in some of its screens. */
class MainActivity : AppCompatActivity(), DefaultHardwareBackBtnHandler, Host {
  private val reactHost get() = (application as ReactApplication).reactHost!!
  private val screens = HashMap<String, ReactScreen>()
  private lateinit var checks: Checks

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null) // the fragments hold live React roots and are always created again
    setContentView(FrameLayout(this).apply { id = R.id.screens })
    checks = Checks(lifecycleScope, this)
    show("A", runChecks = true)
  }

  private fun show(screen: String, runChecks: Boolean) = push(ReactScreen.create(screen, runChecks).also { screens[screen] = it })

  private fun push(screen: Fragment) = supportFragmentManager.beginTransaction().replace(R.id.screens, screen).addToBackStack(null).commit().let { }

  override fun show(screen: String) = show(screen, runChecks = false)

  override fun showNativeScreen() = push(Fragment())

  override fun back() = supportFragmentManager.popBackStack()

  override fun surfaceOf(screen: String) = screens[screen]?.reactView?.contractSurfaceId

  override fun reload() = reactHost.reload("contracts example").let { }

  override fun onResume() {
    super.onResume()
    reactHost.onHostResume(this, this)
  }

  override fun onPause() {
    super.onPause()
    reactHost.onHostPause(this)
  }

  override fun invokeDefaultOnBackPressed() = finish()
}

/** One React root view. */
class ReactScreen : Fragment() {
  private var surface: ReactSurface? = null

  /** Kept while the fragment is on the back stack, as a native app keeps its screens. */
  private val root: View by lazy {
    val host = (requireActivity().application as ReactApplication).reactHost!!
    host.createSurface(requireActivity(), "Screen", requireArguments()).also { surface = it; it.start() }.view!!
  }

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?): View {
    (root.parent as? ViewGroup)?.removeView(root)
    return root
  }

  override fun onDestroy() {
    surface?.stop()
    super.onDestroy()
  }

  val reactView: View get() = root

  companion object {
    fun create(label: String, runChecks: Boolean) = ReactScreen().apply { arguments = bundleOf("label" to label, "runChecks" to runChecks) }
  }
}
