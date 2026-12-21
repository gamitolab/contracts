pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
    // Where the React Native project publishes its library (see android/brownfieldlib/build.gradle.kts).
    maven { url = uri("../../android/build/maven") }
  }
}
rootProject.name = "host"
include(":app")
