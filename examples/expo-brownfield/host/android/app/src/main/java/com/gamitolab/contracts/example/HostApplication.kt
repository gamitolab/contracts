package com.gamitolab.contracts.example

import android.app.Application
import com.gamitolab.contracts.expo.lib.ReactNativeHostManager

/** A native app that knows the Expo app only as a library: it has no JavaScript and no Metro. */
class HostApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    ReactNativeHostManager.shared.initialize(this)
  }
}
