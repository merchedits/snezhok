# Snezhok Native Android R8 / ProGuard Rules

# Kotlinx Serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class xyz.merchedits.snezhok.nativeapp.data.**$$serializer { *; }
-keepclassmembers class xyz.merchedits.snezhok.nativeapp.data.** { *** Companion; }
-keepclasseswithmembers class xyz.merchedits.snezhok.nativeapp.data.** { kotlinx.serialization.KSerializer serializer(...); }

# LiveKit & WebRTC JNI bindings
-keep class livekit.org.webrtc.** { *; }
-keep class io.livekit.android.** { *; }
-dontwarn livekit.org.webrtc.**
-dontwarn org.bouncycastle.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

# Socket.IO
-keep class io.socket.** { *; }
-keep class okhttp3.** { *; }

# Room
-keep class * extends androidx.room.RoomDatabase
-keep @androidx.room.Entity class *
-dontwarn androidx.room.paging.**
