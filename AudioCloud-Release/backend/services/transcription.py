
from faster_whisper import WhisperModel
from pathlib import Path
import time

# Load the model only once, and reuse it for future recordings.
_model = None

def get_model():
    global _model

    if _model is None:
        print("Loading Faster-Whisper model...")
        _model = WhisperModel(
            "base",
            device="cpu",
            compute_type="int8"
        )
        print("Whisper model loaded successfully.")

    return _model


def transcribe_audio(file_path: str):
    path = Path(file_path)

    if not path.exists():
        raise FileNotFoundError("Audio file not found.")

    start_time = time.time()
    model = get_model()

    segments, info = model.transcribe(
        str(path),
        beam_size=5,
        word_timestamps=True,
        vad_filter=True
    )

    transcript_segments = []

    for segment in segments:
        words = []

        if segment.words:
            for word in segment.words:
                words.append({
                    "word": word.word.strip(),
                    "start": round(word.start, 3),
                    "end": round(word.end, 3)
                })

        transcript_segments.append({
            "start": round(segment.start, 3),
            "end": round(segment.end, 3),
            "text": segment.text.strip(),
            "words": words
        })

    return {
        "language": info.language,
        "language_probability": round(info.language_probability, 4),
        "duration": round(info.duration, 2),
        "processing_time": round(time.time() - start_time, 2),
        "segments": transcript_segments
    }
