package xyz.merchedits.snezhok.nativeapp.ui.screens

import android.content.Context
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import java.io.File
import xyz.merchedits.snezhok.nativeapp.data.repository.MediaDraft

internal class VoiceRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var file: File? = null

    fun start() {
        val recording = File.createTempFile("voice-", ".m4a", context.cacheDir)
        file = recording
        val media = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else {
            @Suppress("DEPRECATION")
            MediaRecorder()
        }
        recorder = media
        media.setAudioSource(MediaRecorder.AudioSource.MIC)
        media.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
        media.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
        media.setAudioChannels(1)
        media.setAudioSamplingRate(44_100)
        media.setAudioEncodingBitRate(64_000)
        media.setOutputFile(recording.absolutePath)
        media.prepare()
        media.start()
    }

    fun finish(): MediaDraft {
        val recording = checkNotNull(file)
        try {
            checkNotNull(recorder).stop()
            require(recording.length() > 0)
            file = null
            return MediaDraft(Uri.fromFile(recording), "voice.m4a", "audio/mp4", "audio", "voice")
        } finally {
            cancel()
        }
    }

    fun cancel() {
        recorder?.release()
        recorder = null
        file?.delete()
        file = null
    }
}
