package com.gamitolab.contracts.reactnative

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.core.view.children
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.findViewTreeLifecycleOwner
import com.gamitolab.contracts.ContractIntegration
import com.gamitolab.contracts.R
import java.lang.ref.WeakReference

/**
 * Follows a React Native root view: the user sees it while it is in a window, neither it nor a view around it is
 * hidden, and the fragment or activity that holds it is started. A dialog above it does not cover it; another activity,
 * and a fragment that replaces or hides its own, do.
 *
 * The view holds it, so a closed screen can be collected with it.
 */
internal class SurfaceTracker private constructor(private val id: String, private val root: View) :
  View.OnAttachStateChangeListener, ViewTreeObserver.OnGlobalLayoutListener, LifecycleEventObserver {
  private var isAttached = false
  private var owner: LifecycleOwner? = null
  private var reported: Boolean? = null

  init {
    root.setTag(R.id.gamitolab_contracts_surface, id)
    root.addOnAttachStateChangeListener(this)
    if (root.isAttachedToWindow) onViewAttachedToWindow(root) else report()
  }

  /** Another one follows this surface now: after a reload, an old root view can leave later than the new one comes. */
  private fun dispose() {
    root.removeOnAttachStateChangeListener(this)
    letGo()
  }

  private fun letGo() {
    isAttached = false
    root.viewTreeObserver.removeOnGlobalLayoutListener(this)
    owner?.lifecycle?.removeObserver(this)
    owner = null
  }

  override fun onViewAttachedToWindow(view: View) {
    isAttached = true
    root.viewTreeObserver.addOnGlobalLayoutListener(this)
    owner = root.findViewTreeLifecycleOwner()?.also { it.lifecycle.addObserver(this) }
    report()
  }

  override fun onViewDetachedFromWindow(view: View) {
    letGo()
    report()
  }

  /** Android calls it when a view of the window is shown or hidden, too. */
  override fun onGlobalLayout() = report()

  override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) = report()

  private fun report() {
    val isStarted = owner?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) ?: true
    val isActive = isAttached && isStarted && root.isShown
    if (isActive == reported) return
    reported = isActive
    ContractIntegration.setSurface(id, isActive)
  }

  companion object {
    private const val ATTEMPTS = 50
    private const val DELAY_MS = 100L
    private val main = Handler(Looper.getMainLooper())

    /** The tracker of each surface. Main thread. */
    private val current = HashMap<String, WeakReference<SurfaceTracker>>()

    /** Follows the root view [find] gives, on main. React Native may still be creating it. */
    fun track(id: String, find: () -> View?) {
      main.post { attempt(id, find, ATTEMPTS) }
    }

    private fun follow(id: String, root: View) {
      val gone = current.filterValues { it.get() == null }.keys
      gone.forEach { current.remove(it); ContractIntegration.removeSurface(it) }
      current[id]?.get()?.dispose()
      current[id] = WeakReference(SurfaceTracker(id, root))
    }

    private fun attempt(id: String, find: () -> View?, left: Int) {
      val root = runCatching(find).getOrNull()
      if (root != null) follow(id, root)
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
