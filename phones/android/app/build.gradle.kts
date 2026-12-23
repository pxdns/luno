import groovy.json.JsonSlurper

plugins { id("com.android.application") }

fun pinned(path: String) = JsonSlurper().parse(rootDir.resolve(path)) as Map<*, *>
val gecko = (pinned("../upstream.json")["geckoview"] as Map<*, *>)["version"] as String
val luno = pinned("../../fork/upstream.json")["version"] as String

android {
    namespace = "app.luno"
    compileSdk { version = release(37) { minorApiLevel = 2 } }
    defaultConfig {
        applicationId = "app.luno"
        minSdk = 26
        targetSdk = 37
        versionName = luno
        versionCode = luno.split(".").fold(0) { all, part -> all * 100 + part.toInt() }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    // One file for each kind of processor, so that nobody downloads the others.
    splits.abi { isEnable = true; reset(); include("arm64-v8a", "armeabi-v7a", "x86_64"); isUniversalApk = false }
    // The usual pattern leaves out folders like _locales, which extensions need.
    androidResources { ignoreAssetsPattern = "!.git:!.DS_Store"; noCompress += "ja" }
    packaging.jniLibs.useLegacyPackaging = true
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}

dependencies {
    implementation("org.mozilla.geckoview:geckoview-omni:$gecko")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
