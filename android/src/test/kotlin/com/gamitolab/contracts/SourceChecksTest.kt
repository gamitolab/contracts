package com.gamitolab.contracts

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The app-facing API's rules as checks over the sources: no Nitro type, the surface words only in the explicit form,
 * `kotlin.coroutines` only. The tests run from the Gradle project directory.
 */
class SourceChecksTest {
  private val main = File("src/main/kotlin")
  private val goldenFacades = File("../test/fixtures/golden").listFiles()!!.map { it.resolve("kotlin/facade") }.filter { it.isDirectory }

  private fun kotlinFiles(root: File) = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()

  /**
   * The leak pattern: Nitro's own names, any `NitroUI` name (the base's barrier rejects it in a published interface)
   * and a Nitro core module such as `NitroContractsCore`. The package `nitroui` is lower case.
   */
  private val leak = Regex("margelo|com\\.margelo|NitroModules|NitroUI|Nitro[A-Z][a-zA-Z]*Core|HybridObject|AnyMap|Promise<")

  @Test fun test_leakPattern_catchesCoreAndNitroUINames_notTheFacadePackage() {
    assertTrue(leak.containsMatchIn("NitroContractsCoreOnLoad"))
    assertTrue(leak.containsMatchIn("// built on NitroUIRuntime"))
    assertTrue(!leak.containsMatchIn("package com.gamitolab.contracts"))
  }

  @Test fun test_appFacingAPI_hasNoNitroTypes() {
    val files = kotlinFiles(main) + kotlinFiles(File("nitro/kotlin")) + goldenFacades.flatMap { kotlinFiles(it) }
    assertTrue(files.size > 10)
    val hits = files.flatMap { file -> file.readLines().filter { leak.containsMatchIn(it) }.map { "${file.path}: $it" } }
    assertEquals(emptyList<String>(), hits)
  }

  /**
   * `surface` and `container`, any case, appear in public declarations only in the explicit form. A file whose
   * top-level declarations are all internal or private declares nothing public; comments are not declarations.
   */
  @Test fun test_surfaceWords_onlyInExplicitForm() {
    val words = Regex("surface|container", RegexOption.IGNORE_CASE)
    val topLevel = Regex("^(public |internal |private )?(data |sealed |abstract |open |enum |annotation |fun )*(class|interface|object|fun|val|var|typealias) ")
    val hits = ArrayList<String>()
    for (file in kotlinFiles(main) + kotlinFiles(File("nitro/kotlin")) + goldenFacades.flatMap { kotlinFiles(it) }) {
      if (file.name == "ExplicitForm.kt" || file.name == "ExplicitFormHosts.kt") continue
      val lines = file.readLines()
      val declaresPublic = lines.any { topLevel.containsMatchIn(it) && !it.startsWith("internal ") && !it.startsWith("private ") }
      if (!declaresPublic) continue
      lines.filter { words.containsMatchIn(it) }
        .filterNot { it.trimStart().let { t -> t.startsWith("//") || t.startsWith("*") || t.startsWith("/*") } }
        .forEach { hits += "${file.path}: $it" }
    }
    assertEquals(emptyList<String>(), hits)
  }

  @Test fun explicit_form_is_the_only_public_file_naming_it() {
    val explicit = main.resolve("com/gamitolab/contracts/ExplicitForm.kt").readText()
    assertTrue(explicit.contains("fun <C> ContractSurface.consume("))
    // The base's hosts get the same form, from the Android library.
    val hosts = File("nitro/kotlin/com/gamitolab/contracts/ExplicitFormHosts.kt").readText()
    assertTrue(hosts.contains("fun <C> SurfaceHost.consume(contract: Contract<*, C, *>): C"))
  }

  /**
   * The golden facades of every set compile against this runtime: `samples` in this source set (these tests use
   * its contracts), `wide`, `returns` and `long` in their own source sets, which `test` depends on (build.gradle.kts).
   */
  @Test fun test_goldenFacade_typechecksAgainstRuntime() {
    for (name in listOf("Shop", "ShopConsumer", "ShopFunctions", "Orders", "Loyalty", "BackHandler")) {
      Class.forName("com.gamitolab.contracts.$name")
    }
    for (set in listOf("goldenWide", "goldenReturns", "goldenLong")) {
      val classes = File("build/classes/kotlin/$set")
      assertTrue("$set compiled", classes.walkTopDown().any { it.extension == "class" })
    }
  }

  @Test fun main_sources_do_not_import_kotlinx_coroutines() {
    val hits = kotlinFiles(main).flatMap { file -> file.readLines().filter { it.contains("kotlinx.coroutines") }.map { "${file.path}: $it" } }
    assertEquals(emptyList<String>(), hits)
  }
}
