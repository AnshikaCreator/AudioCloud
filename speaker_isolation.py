from pathlib import Path
from time import perf_counter
from uuid import uuid4

import numpy as np
import soundfile as sf

from services.audio_loader import load_audio
from services.diarization import diarize_audio

ISOLATED_DIR = Path(__file__).resolve().parents[1] / "isolated_audio"


def isolate_speaker(audio_path: str, speaker_id: str, mode: str = "speech"):
    started = perf_counter()
    if mode not in ("speech", "timeline"):
        raise ValueError("Unknown extraction mode.")
    analysis = diarize_audio(audio_path)
    if speaker_id not in analysis["speakers"]:
        raise ValueError("Speaker not found.")
    audio, rate = load_audio(audio_path)
    # Existing loader returns mono or channels first.
    frames = audio.shape[-1]
    ranges = []
    for s in sorted(analysis["segments"], key=lambda x: x["start"]):
        if s["speaker"] != speaker_id:
            continue
        a = max(0, round(s["start"] * rate))
        b = min(frames, round(s["end"] * rate))
        if b <= a:
            continue
        if ranges and a <= ranges[-1][1]:
            ranges[-1][1] = max(b, ranges[-1][1])
        else:
            ranges.append([a, b])
    if not ranges:
        raise ValueError("No usable speech for this speaker.")

    speech = sum(b - a for a, b in ranges)
    size = speech if mode == "speech" else frames
    output = np.zeros((*audio.shape[:-1], size), dtype=np.float32)
    cursor = 0
    for a, b in ranges:
        offset = cursor if mode == "speech" else a
        clip = output[..., offset:offset + b - a]
        clip[...] = audio[..., a:b]
        fade = min(round(rate * 0.005), (b - a) // 2)
        if fade > 1:
            ramp = np.linspace(0, 1, fade, dtype=np.float32)
            clip[..., :fade] *= ramp
            clip[..., -fade:] *= ramp[::-1]
        cursor += b - a

    ISOLATED_DIR.mkdir(exist_ok=True, parents=True)
    path = ISOLATED_DIR / f"isolated_{uuid4().hex}.wav"
    sf.write(str(path), output.T, rate, subtype="PCM_16")
    return dict(speaker=speaker_id, filename=path.name, output_path=str(path),
                mode=mode, duration_seconds=round(size / rate, 3),
                original_seconds=round(frames / rate, 3),
                speech_seconds=round(speech / rate, 3),
                segments_isolated=len(ranges), sample_rate=rate,
                processing_seconds=round(perf_counter() - started, 3))
