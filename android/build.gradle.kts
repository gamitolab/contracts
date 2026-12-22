import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// The oldest Kotlin a supported framework compiles these sources with.
plugins {
  kotlin("jvm") version "2.2.0"
}

// Bytecode for Java 17, like the repository's Android modules, compiled by whatever JDK runs Gradle
// (no toolchain download).
java {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
}
kotlin {
  compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

// The emitted app-facing Kotlin (the golden files of `test/fixtures/golden`, read-only) compiles against this runtime. The `samples` set is part
// of the tests, which use its contracts; the other golden sets only compile, each on its own because they share
// one package and may declare the same type names.
val goldens = file("../test/fixtures/golden")
sourceSets {
  test { kotlin.srcDir(goldens.resolve("samples/kotlin/facade")) }
}
val goldenSets = listOf("wide", "returns", "long", "names")
goldenSets.forEach { set ->
  val name = "golden" + set.replaceFirstChar { it.uppercase() }
  sourceSets.create(name) { kotlin.srcDir(goldens.resolve("$set/kotlin/facade")) }
}
kotlin {
  val main = target.compilations.getByName("main")
  goldenSets.forEach { set ->
    target.compilations.getByName("golden" + set.replaceFirstChar { it.uppercase() }).associateWith(main)
  }
}

dependencies {
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
  testImplementation("junit:junit:4.13.2")
}

tasks.named("check") {
  dependsOn(goldenSets.map { "compileGolden" + it.replaceFirstChar { c -> c.uppercase() } + "Kotlin" })
}
tasks.test {
  dependsOn(goldenSets.map { "compileGolden" + it.replaceFirstChar { c -> c.uppercase() } + "Kotlin" })
  testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
