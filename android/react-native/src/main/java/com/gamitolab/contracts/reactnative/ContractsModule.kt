@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts.reactnative

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import com.gamitolab.contracts.InternalContractsApi
import com.gamitolab.contracts.JSRuntime

/** Tells the contracts library which root views the user sees and when the React Native instance ends. */
class ContractsModule(context: ReactApplicationContext) : NativeGamitolabContractsSpec(context) {
  @Volatile private var generation = 0L

  init {
    // JavaScript asked for this module, which it does before it uses a contract.
    JSRuntime.announceOwnThread()
  }

  /** Where JavaScript runs, right after it said hello. */
  override fun connected(): Double {
    generation = JSRuntime.caller?.generation ?: 0L
    return generation.toDouble()
  }

  override fun track(surfaceId: String) {
    val tag = surfaceId.toIntOrNull() ?: return
    SurfaceTracker.track(surfaceId) { UIManagerHelper.getUIManager(reactApplicationContext, UIManagerType.FABRIC)?.resolveView(tag) }
  }

  override fun invalidate() {
    JSRuntime.current?.takeIf { it.generation == generation }?.end()
    super.invalidate()
  }
}

class ContractsPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == NativeGamitolabContractsSpec.NAME) ContractsModule(reactContext) else null

  override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
    val name = NativeGamitolabContractsSpec.NAME
    mapOf(name to ReactModuleInfo(name, name, canOverrideExistingModule = false, needsEagerInit = false, isCxxModule = false, isTurboModule = true))
  }
}
