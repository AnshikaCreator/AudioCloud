
from pathlib import Path
import librosa
import numpy as np


def load_audio(file_path: str):
    """
    Load an audio recording without changing its original sample rate.
    Returns audio signal and sample rate.
    """

    path = Path(file_path)

    if not path.exists():
        raise FileNotFoundError("Audio file not found.")

    audio, sample_rate = librosa.load(
        str(path),
        sr=None,
        mono=False
    )

    if audio.size == 0:
        raise ValueError("The audio file is empty.")

    return audio, sample_rate
