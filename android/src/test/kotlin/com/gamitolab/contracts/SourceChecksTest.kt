@file:OptIn(InternalContractsApi::class)

package com.gamitolab.contracts

import appcontracts.*

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The app-facing API's rules as checks over the sources. The tests run from the Gradle project directory.
 */
class SourceChecksTest {
  private val main = File("src/main/kotlin")
  private val goldenFacades = File("../test/fixtures/golden").listFiles()!!.map { it.resolve("kotlin/facade") }.filter { it.isDirectory }

  private fun kotlinFiles(root: File) = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()

  /** Names that must not reach an app: Nitro's own, a framework's, and those of a generated core module. */
  private val leak = Regex("margelo|com\\.margelo|NitroModules|NitroUI|Nitro[A-Z][a-zA-Z]*Core|HybridObject|AnyMap|Promise<")

  @Test fun test_leakPattern_catchesCoreAndNitroUINames_notTheFacadePackage() {
    assertTrue(leak.containsMatchIn("NitroContractsCoreOnLoad"))
    assertTrue(leak.containsMatchIn("// built on NitroUIRuntime"))
    assertTrue(!leak.containsMatchIn("package com.gamitolab.contracts"))
  }

  @Test fun test_appFacingAPI_hasNoNitroTypes() {
    val files = kotlinFiles(main) + goldenFacades.flatMap { kotlinFiles(it) }
    assertTrue(files.size > 10)
    val hits = files.flatMap { file -> file.readLines().filter { leak.containsMatchIn(it) }.map { "${file.path}: $it" } }
    assertEquals(emptyList<String>(), hits)
  }

  /**
   * The golden facades of every set compile against this runtime: `samples` in this source set (these tests use
   * its contracts), `wide`, `returns`, `long` and `names` in their own source sets, which `test` depends on (build.gradle.kts).
   */
  @Test fun test_goldenFacade_typechecksAgainstRuntime() {
    for (name in listOf("Shop", "ShopConsumer", "ShopFunctions", "Orders", "Loyalty", "BackHandler")) {
      Class.forName("appcontracts.$name")
    }
    for (set in listOf("goldenWide", "goldenReturns", "goldenLong", "goldenNames")) {
      val classes = File("build/classes/kotlin/$set")
      assertTrue("$set compiled", classes.walkTopDown().any { it.extension == "class" })
    }
  }
}
