package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import xyz.merchedits.snezhok.nativeapp.calls.CallController
import xyz.merchedits.snezhok.nativeapp.calls.CallError

@Composable
fun rememberCallPermission(controller: CallController, action: (Boolean) -> Unit): (Boolean) -> Unit {
    val context = LocalContext.current
    var requestedVideo by remember { mutableStateOf(false) }
    val callback by rememberUpdatedState(action)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        when {
            grants[Manifest.permission.RECORD_AUDIO] == false -> controller.error(CallError.Microphone)
            grants[Manifest.permission.CAMERA] == false -> controller.error(CallError.Camera)
            else -> callback(requestedVideo)
        }
    }
    return { video ->
        requestedVideo = video
        val missing = buildList {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                add(Manifest.permission.RECORD_AUDIO)
            if (video && ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
                add(Manifest.permission.CAMERA)
            if (android.os.Build.VERSION.SDK_INT >= 31 &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED)
                add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (missing.isEmpty()) callback(video) else launcher.launch(missing.toTypedArray())
    }
}

