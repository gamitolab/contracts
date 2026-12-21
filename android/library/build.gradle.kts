// The Android library of @gamitolab/contracts, included by a host's Gradle build as project
// `:gamitolab_contracts` next to Nitro UI's `:runtime`, like the base's own library module.
//
// One Kotlin module holds the fixed runtime (`../src/main/kotlin`, also built alone on the JVM by `../build.gradle.kts`
// for the unit tests), the generated facade and adapters (`../../generated/kotlin`) and nitrogen's Kotlin bindings:
// the adapters reach the runtime's `internal` members. `../nitro-ui.gradle` drops nitrogen's Kotlin from
// `:runtime`, so each class compiles once. The C++ side (nitrogen's JNI code) compiles into `:runtime`'s native
// library through the `modules.cmake` that `nitro-ui prepare` writes.
plugins {
  id("com.android.library")
  id("org.jetbrains.kotlin.android")
}

// The package ships no contract code. Without the app's generated Kotlin facade, stop here with a message that
// names the command, instead of a compile error in nitrogen's or the adapters' code.
if (file("../../generated/kotlin/facade").walkTopDown().none { it.isFile && it.extension == "kt" }) {
  throw GradleException(
    "contracts: the app's contract code was not generated. " +
      "Run `contracts generate` (package README, \"Generating\") before building the app.",
  )
}

android {
  namespace = "com.gamitolab.contracts"
  compileSdk = 36
  defaultConfig {
    minSdk = 26
    // Keeps what is found by name: the binding (ContractRuntime.BINDER) and the classes the engine calls through JNI.
    consumerProguardFiles("consumer-rules.pro")
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  sourceSets["main"].java.srcDirs(
    file("../src/main/kotlin"),
    // The Android-only port implementations (they import Android classes, so the JVM tests do not compile them).
    file("../nitro/kotlin"),
    file("../../generated/kotlin/facade"),
    file("../../generated/kotlin/core"),
    file("../../nitrogen/generated/android/kotlin"),
  )
}

kotlin {
  compilerOptions {
    jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    moduleName.set("@gamitolab/contracts")
  }
}

dependencies {
  // Nitro core's Kotlin (HybridObject, Promise, Callback) compiles inside `:runtime`. Not `api`: no public
  // signature of this library names it.
  implementation(project(":runtime"))
  // The base (the binding and the explicit form). A host that includes the base's own Gradle module compiles it there;
  // otherwise the base's Kotlin compiles inside `:runtime` (the base's `android/build.gradle` hook).
  if (rootProject.findProject(":nitro-ui-brownfield") != null) implementation(project(":nitro-ui-brownfield"))
  // nitrogen's bindings use fbjni's HybridData and the DoNotStrip annotation.
  implementation("com.facebook.fbjni:fbjni:0.7.0")
  implementation("com.facebook.yoga:proguard-annotations:1.19.0")
}
