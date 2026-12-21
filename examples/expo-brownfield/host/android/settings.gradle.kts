pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
    // Where the Expo project publishes its library (see app.json).
    maven { url = uri("../../build/maven") }
  }
}
rootProject.name = "host"
include(":app")
