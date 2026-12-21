package com.gamitolab.contracts.reactnative

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import androidx.core.view.children
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.findViewTreeLifecycleOwner
import com.gamitolab.contracts.ContractIntegration
import com.gamitolab.contracts.R

/**
 * Follows a React Native root view: the user sees it while it is in a window and the fragment or activity that holds it
 * is started. A dialog above it does not cover it; another activity or a replaced fragment does.
 */
internal class SurfaceTracker private constructor(private val id: String, private val root: View) : View.OnAttachStateChangeListener, LifecycleEventObserver {
  private var owner: LifecycleOwner? = null

  init {
    root.setTag(R.id.gamitolab_contracts_surface, id)
    root.addOnAttachStateChangeListener(this)
    if (root.isAttachedToWindow) onViewAttachedToWindow(root) else ContractIntegration.setSurface(id, isActive = false)
  }

  override fun onViewAttachedToWindow(view: View) {
    owner = view.findViewTreeLifecycleOwner()
    // Adding the observer reports the current state at once.
    owner?.lifecycle?.addObserver(this) ?: ContractIntegration.setSurface(id, isActive = true)
  }

  override fun onViewDetachedFromWindow(view: View) {
    owner?.lifecycle?.removeObserver(this)
    owner = null
    ContractIntegration.setSurface(id, isActive = false)
  }

  override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {
    when (event) {
      Lifecycle.Event.ON_START -> ContractIntegration.setSurface(id, isActive = true)
      Lifecycle.Event.ON_STOP -> ContractIntegration.setSurface(id, isActive = false)
      else -> Unit
    }
  }

  companion object {
    private const val ATTEMPTS = 50
    private const val DELAY_MS = 100L
    private val main = Handler(Looper.getMainLooper())

    /** Follows the root view [find] gives, on main. React Native may still be creating it. */
    fun track(id: String, find: () -> View?) {
      main.post { attempt(id, find, ATTEMPTS) }
    }

    private fun attempt(id: String, find: () -> View?, left: Int) {
      val root = runCatching(find).getOrNull()
      if (root != null) SurfaceTracker(id, root)
      else if (left > 0) main.postDelayed({ attempt(id, find, left - 1) }, DELAY_MS)
    }
  }
}

/**
 * The surface of the React Native root view this view is or contains, for `Contracts.consume(contract, surface)`. Null
 * until a component in it has used a contract.
 */
val View.contractSurfaceId: String?
  get() = getTag(R.id.gamitolab_contracts_surface) as? String
    ?: (this as? ViewGroup)?.children?.firstNotNullOfOrNull { it.contractSurfaceId }
