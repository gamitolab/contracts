package com.gamitolab.contracts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/**
 * The binding to the base. The base's classes need Android, so the glue in `nitro/kotlin` (`BaseBinding`, found by
 * name at the first entry (FirstEntryTest), the explicit form on `SurfaceHost`) is checked by the Android build; here [BaseSignals] runs
 * against fakes of the base, fed the way `BaseBinding` feeds it from `BrownfieldRuntimeListener`.
 */
class BindingTest {
  private val log = ArrayList<String>()
  private val base = HashMap<String, SurfaceActivityState>()
  private var generation = 1L
  private lateinit var main: FakeMainThread
  private lateinit var signals: BaseSignals

  @Before fun setUp() {
    ContractRuntime.unbindForTests()
    main = FakeMainThread()
    signals = BaseSignals(readActivity = { base[it] }, readGeneration = { generation })
  }

  @Test fun baseSignals_readThroughTheBase_andFanOutInOrder() {
    base["A"] = SurfaceActivityState(isActive = true, activatedAt = 4)
    assertEquals(SurfaceActivityState(true, 4), signals.activity("A"))
    assertNull(signals.activity("B"))
    assertEquals(1L, signals.generation)
    generation = 2
    assertEquals(2L, signals.generation)
    val first = signals.addListener { id: String -> log += "1:$id" }
    signals.addListener { id: String -> log += "2:$id" }
    signals.addListener(
      object : RuntimeLifecycleListener {
        override fun onRuntimeWillDestroy(generation: Long) { log += "destroy:$generation" }

        override fun onRuntimeReady(generation: Long) { log += "ready:$generation" }
      },
    )
    signals.surfaceChanged("A")
    first.remove()
    first.remove()
    signals.surfaceChanged("B")
    signals.runtimeWillDestroy(2)
    signals.runtimeReady(3)
    assertEquals(listOf("1:A", "2:A", "2:B", "destroy:2", "ready:3"), log)
  }

  /**
   * The runtime bound to [BaseSignals]: resolution rule 2 follows the base's activation order; "will destroy" drops
   * React lines.
   */
  @Test fun runtimeBoundToBaseSignals_routesByBaseActivity_andDropsOnWillDestroy() {
    ContractRuntime.bind(RuntimePorts(main, signals, signals))
    Contracts.provide(Orders, object : OrdersProvider {
      override fun showOrder(id: String): Boolean { log += "host"; return true }
    })
    ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { log += "s1"; true }, "S1", true)
    ContractCore.provideFromJS(Orders, Orders.hash, ordersFunctions { log += "s2"; true }, "S2", true)
    base["S1"] = SurfaceActivityState(isActive = true, activatedAt = 7)
    base["S2"] = SurfaceActivityState(isActive = true, activatedAt = 5)
    signals.surfaceChanged("S1")
    Contracts.consume(Orders).showOrder("A-1")
    base["S1"] = SurfaceActivityState(isActive = false, activatedAt = 7)
    signals.surfaceChanged("S1")
    Contracts.consume(Orders).showOrder("A-1")
    signals.runtimeWillDestroy(1)
    generation = 2
    Contracts.consume(Orders).showOrder("A-1")
    assertEquals(listOf("s1", "s2", "host"), log)
  }
}
