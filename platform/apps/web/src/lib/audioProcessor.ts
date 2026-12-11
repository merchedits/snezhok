/**
 * Discord-grade Web Audio pipeline:
 * 1. Enhanced DSP microphone processing for "high" noise suppression (85Hz rumble
 *    high-pass + vocal clarity shelf + smooth dynamic noise gate + anti-clip compressor).
 * 2. Per-participant GainNode mixer supporting 0-200% volume boost, local mute,
 *    separate screen-share audio level, and global Deafen.
 */
export interface EnhancedMicChain {
  outputTrack: MediaStreamTrack;
  dispose: () => void;
}

export function createEnhancedMicChain(rawTrack: MediaStreamTrack): EnhancedMicChain | null {
  if (typeof AudioContext === "undefined") return null;
  try {
    const context = new AudioContext({ latencyHint: "interactive" });
    const source = context.createMediaStreamSource(new MediaStream([rawTrack]));

    // Remove low-frequency desk/AC/fan rumble below human voice fundamental.
    const highPass = context.createBiquadFilter();
    highPass.type = "highpass";
    highPass.frequency.value = 85;
    highPass.Q.value = 0.707;

    // Gentle high-cut above 12kHz to strip keyboard/hiss harmonics.
    const lowPass = context.createBiquadFilter();
    lowPass.type = "lowpass";
    lowPass.frequency.value = 12_500;
    lowPass.Q.value = 0.707;

    // Smooth compressor prevents shout clipping while raising soft speech.
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.14;

    // Adaptive soft noise gate using RMS analyzer on an animation timer.
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    const gate = context.createGain();
    gate.gain.value = 1;

    const destination = context.createMediaStreamDestination();
    source.connect(highPass);
    highPass.connect(lowPass);
    lowPass.connect(analyser);
    lowPass.connect(gate);
    gate.connect(compressor);
    compressor.connect(destination);

    const samples = new Float32Array(analyser.fftSize);
    let holdUntil = 0;
    const timer = window.setInterval(() => {
      if (context.state !== "running") return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
      const rms = Math.sqrt(sum / samples.length);
      const now = performance.now();
      if (rms > 0.008) holdUntil = now + 220;
      const target = now <= holdUntil ? 1 : 0.06;
      gate.gain.setTargetAtTime(target, context.currentTime, target === 1 ? 0.01 : 0.06);
    }, 30);

    void context.resume().catch(() => undefined);
    const outputTrack = destination.stream.getAudioTracks()[0];
    if (!outputTrack) {
      window.clearInterval(timer);
      void context.close().catch(() => undefined);
      return null;
    }
    return {
      outputTrack,
      dispose: () => {
        window.clearInterval(timer);
        outputTrack.stop();
        source.disconnect();
        if (context.state !== "closed") void context.close().catch(() => undefined);
      },
    };
  } catch {
    return null;
  }
}

export interface ParticipantVolumeNode {
  setGain: (volume: number, muted: boolean) => void;
  dispose: () => void;
}

/** Attaches a remote MediaStreamTrack through a Web Audio GainNode so volume can
 *  be boosted up to 200% (gain 2.0) beyond HTMLAudioElement's 1.0 limit. */
export function attachBoostableAudio(
  track: MediaStreamTrack,
  sinkElement: HTMLAudioElement,
  initialGain: number,
): ParticipantVolumeNode {
  if (typeof AudioContext === "undefined") {
    sinkElement.volume = Math.min(1, Math.max(0, initialGain));
    return {
      setGain: (volume, muted) => {
        sinkElement.muted = muted;
        sinkElement.volume = Math.min(1, Math.max(0, volume));
      },
      dispose: () => undefined,
    };
  }
  try {
    const context = new AudioContext({ latencyHint: "interactive" });
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const gain = context.createGain();
    gain.gain.value = Math.min(2, Math.max(0, initialGain));
    const dest = context.createMediaStreamDestination();
    source.connect(gain);
    gain.connect(dest);
    sinkElement.srcObject = dest.stream;
    void context.resume().catch(() => undefined);
    return {
      setGain: (volume, muted) => {
        sinkElement.muted = muted;
        const clamped = muted ? 0 : Math.min(2, Math.max(0, volume));
        gain.gain.setTargetAtTime(clamped, context.currentTime, 0.015);
      },
      dispose: () => {
        source.disconnect();
        if (context.state !== "closed") void context.close().catch(() => undefined);
      },
    };
  } catch {
    sinkElement.volume = Math.min(1, Math.max(0, initialGain));
    return {
      setGain: (volume, muted) => {
        sinkElement.muted = muted;
        sinkElement.volume = Math.min(1, Math.max(0, volume));
      },
      dispose: () => undefined,
    };
  }
}
