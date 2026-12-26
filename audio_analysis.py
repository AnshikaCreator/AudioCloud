
import numpy as np
import librosa


def analyze_audio(audio, sample_rate, waveform_points=1200):
    """
    Generate basic acoustic measurements and
    compact waveform data for the frontend.
    """

    # Convert stereo to mono for general measurements
    if audio.ndim == 2:
        mono_audio = np.mean(audio, axis=0)
        channels = audio.shape[0]
    else:
        mono_audio = audio
        channels = 1

    duration = len(mono_audio) / sample_rate

    # Calculate RMS loudness
    rms = float(np.sqrt(np.mean(mono_audio ** 2)))

    # Calculate peak amplitude
    peak = float(np.max(np.abs(mono_audio)))

    # Generate waveform using min/max values per segment
    chunk_size = max(1, len(mono_audio) // waveform_points)

    waveform = []

    for start in range(0, len(mono_audio), chunk_size):
        chunk = mono_audio[start:start + chunk_size]

        if len(chunk) == 0:
            continue

        waveform.append({
            "min": round(float(np.min(chunk)), 5),
            "max": round(float(np.max(chunk)), 5)
        })

    # Extract acoustic features
    spectral_centroid = librosa.feature.spectral_centroid(
        y=mono_audio,
        sr=sample_rate
    )

    return {
        "duration_seconds": round(duration, 2),
        "sample_rate": sample_rate,
        "channels": channels,
        "rms_level": round(rms, 5),
        "peak_amplitude": round(peak, 5),
        "spectral_centroid_mean": round(
            float(np.mean(spectral_centroid)), 2
        ),
        "waveform": waveform
    }
