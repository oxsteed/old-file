import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// FCM gate (decision A-5): Firebase is Emile-domain. Without
// app/google-services.json the build must stay green with push honestly
// unavailable: no google-services plugin, no Firebase dependencies, and the
// src/fcm source set (messaging service + registrar) is not compiled.
// Dropping the real file in flips all three on; nothing is faked.
val googleServicesJson: File = file("google-services.json")
val fcmEnabled: Boolean = googleServicesJson.exists()
if (fcmEnabled) {
    apply(plugin = "com.google.gms.google-services")
}

android {
    namespace = "com.oxsteed"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.oxsteed"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        vectorDrawables { useSupportLibrary = true }
        // Same origin as the web app: server mounts the API under /api.
        // Override for staging: -PoxsteedApiBaseUrl=https://staging.example/api
        val apiBase = (project.findProperty("oxsteedApiBaseUrl") as String?)
            ?: "https://oxsteed.com/api"
        buildConfigField("String", "API_BASE_URL", "\"$apiBase\"")
        buildConfigField("boolean", "FCM_ENABLED", fcmEnabled.toString())
    }
    buildTypes {
        release {
            // Release-shaped before Play (audit HIGH8): minify + resource
            // shrink. Signing custody stays Emile's; CI builds unsigned
            // release artifacts to prove the shape compiles.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true; buildConfig = true }
    packaging { resources { excludes += "/META-INF/{AL2.0,LGPL2.1}" } }
    sourceSets {
        if (fcmEnabled) {
            getByName("main") {
                java.srcDir("src/fcm/java")
                manifest.srcFile("src/main/AndroidManifest.xml")
            }
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.8.5")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    // Passkeys via Credential Manager against the existing /api/passkeys leg.
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    if (fcmEnabled) {
        implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
        implementation("com.google.firebase:firebase-messaging")
    }
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}
