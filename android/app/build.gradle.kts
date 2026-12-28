plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

android {
    namespace = "xyz.dialogmsg.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "xyz.dialogmsg.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 20
        versionName = "1.7.0"

        // /go/ is the server's own "wherever this person uses Dialog": the beta, the classic
        // app, or the sign-in page. Never the marketing landing page.
        // android/test/offline.mjs builds one that talks to a server on the same computer: -PappUrl=…
        buildConfigField("String", "APP_URL", "\"${providers.gradleProperty("appUrl").orNull ?: "https://dialogmsg.xyz/go/"}\"")
    }

    // Release signing — keystore details come from the environment (set by CI).
    // If no keystore is provided, assembleRelease produces an unsigned APK.
    val ksPath = System.getenv("DIALOG_KEYSTORE")
    signingConfigs {
        if (ksPath != null) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("DIALOG_KS_PASS")
                keyAlias = System.getenv("DIALOG_KEY_ALIAS")
                keyPassword = System.getenv("DIALOG_KEY_PASS")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            if (ksPath != null) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    // Firebase Cloud Messaging — lets the server wake the app for messages/calls
    // even when it's fully closed (no always-on background service needed).
    implementation(platform("com.google.firebase:firebase-bom:33.1.2"))
    implementation("com.google.firebase:firebase-messaging")
}
