pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        maven("https://maven.mozilla.org/maven2/") { content { includeGroupAndSubgroups("org.mozilla") } }
    }
}
rootProject.name = "luno"
include(":app")
