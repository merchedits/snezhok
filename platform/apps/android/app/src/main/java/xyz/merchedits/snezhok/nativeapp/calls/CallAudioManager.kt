package xyz.merchedits.snezhok.nativeapp.calls

import com.twilio.audioswitch.AudioDevice
import io.livekit.android.audio.AudioSwitchHandler
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

data class AudioRoutes(val devices: List<AudioDevice> = emptyList(), val selected: AudioDevice? = null)

class CallAudioManager {
    private val routesState = MutableStateFlow(AudioRoutes())
    val routes = routesState.asStateFlow()
    private var handler: AudioSwitchHandler? = null
    private val listener: (List<AudioDevice>, AudioDevice?) -> Unit = { available, selected ->
        routesState.value = AudioRoutes(available, selected)
    }

    fun attach(next: AudioSwitchHandler?) {
        handler?.unregisterAudioDeviceChangeListener(listener)
        handler = next
        routesState.value = if (next == null) AudioRoutes() else AudioRoutes(next.availableAudioDevices, next.selectedAudioDevice)
        next?.registerAudioDeviceChangeListener(listener)
    }

    fun select(device: AudioDevice) { handler?.selectDevice(device) }
}
