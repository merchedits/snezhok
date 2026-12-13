package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import xyz.merchedits.snezhok.nativeapp.calls.CallController
import xyz.merchedits.snezhok.nativeapp.calls.CallError
import xyz.merchedits.snezhok.nativeapp.ui.i18n.tr

@Composable
fun rememberCallPermission(
    controller: CallController,
    targetStreamId: () -> String? = { null },
    action: (Boolean) -> Unit,
): (Boolean) -> Unit {
    val context = LocalContext.current
    var requestedVideo by remember { mutableStateOf(false) }
    var showActive by remember { mutableStateOf(false) }
    if (showActive) {
        AlertDialog(
            onDismissRequest = { showActive = false },
            title = { Text(tr("You’re already in a call", "Вы уже в звонке")) },
            text = { Text(tr("Leave your current call before starting another.", "Чтобы начать новый звонок, завершите текущий.")) },
            confirmButton = {
                TextButton(onClick = { showActive = false; controller.minimize(false) }) {
                    Text(tr("Return to call", "Вернуться к звонку"))
                }
            },
            dismissButton = {
                TextButton(onClick = { showActive = false }) { Text(tr("Cancel", "Отмена")) }
            }
        )
    }
    val callback by rememberUpdatedState(action)
    val streamLookup by rememberUpdatedState(targetStreamId)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
        when {
            grants[Manifest.permission.RECORD_AUDIO] == false -> controller.error(CallError.Microphone)
            requestedVideo && grants[Manifest.permission.CAMERA] == false -> controller.error(CallError.Camera)
            else -> callback(requestedVideo)
        }
    }
    return request@{ video ->
        val streamId = streamLookup()
        if (streamId != null && controller.returnToCallIfActive(streamId)) {
            return@request
        }
        if (controller.state.value.active != null) {
            showActive = true
            return@request
        }
        requestedVideo = video
        val missing = buildList {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                add(Manifest.permission.RECORD_AUDIO)
            if (video && ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
                add(Manifest.permission.CAMERA)
        }
        if (missing.isEmpty()) callback(video) else launcher.launch(missing.toTypedArray())
    }
}
