package com.gamitolab.contracts.example

import android.app.Application
import com.contractsrn.ReactNativeHostManager

/** A native app that knows React Native only as a library: it has no JavaScript and no Metro. */
class HostApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    ReactNativeHostManager.initialize(this)
  }
}
