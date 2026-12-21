// Builds and tests the Android runtime on the JVM: it needs neither Nitro, nor React Native, nor a device.
// Apps do not use this build. They compile the same sources through `react-native/` or `nitro-ui.gradle`.
pluginManagement {
  repositories { gradlePluginPortal(); mavenCentral() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories { mavenCentral() }
}
rootProject.name = "contracts-android"
