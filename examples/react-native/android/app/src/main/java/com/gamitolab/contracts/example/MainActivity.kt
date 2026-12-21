package com.gamitolab.contracts.example

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment
import com.facebook.react.ReactApplication
import com.facebook.react.interfaces.fabric.ReactSurface
import com.facebook.react.modules.core.DefaultHardwareBackBtnHandler

/** A native app that shows React Native in some of its screens. */
class MainActivity : AppCompatActivity(), DefaultHardwareBackBtnHandler {
  private val reactHost get() = (application as ReactApplication).reactHost!!
  private lateinit var checks: Checks

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null) // the fragments hold live React roots and are always created again
    setContentView(FrameLayout(this).apply { id = R.id.screens })
    checks = Checks(this)
    show(ReactScreen.create("A", runChecks = true))
  }

  fun show(screen: Fragment) = supportFragmentManager.beginTransaction().replace(R.id.screens, screen).addToBackStack(null).commit().let { }

  fun back() = supportFragmentManager.popBackStack()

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
    fun create(label: String, runChecks: Boolean = false) = ReactScreen().apply { arguments = bundleOf("label" to label, "runChecks" to runChecks) }
  }
}
