
import os
import subprocess
import json
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parent.parent

DIARIZATION_PYTHON = (
    BACKEND_DIR / ".diarization_env" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
)


from functools import lru_cache
from threading import Lock
from time import perf_counter
from copy import deepcopy

_lock = Lock()


@lru_cache(maxsize=32)
def _cached(path, modified_ns, size):
    return _run_worker(path)


def diarize_audio(audio_path: str):
    path = Path(audio_path).resolve()
    stat = path.stat()
    start = perf_counter()
    # Serialize CPU workers to avoid concurrent model loads on the laptop.
    with _lock:
        before = _cached.cache_info().hits
        result = _cached(str(path), stat.st_mtime_ns, stat.st_size)
        hit = _cached.cache_info().hits > before
    print(f"Diarization {'cache hit' if hit else 'computed'} in {perf_counter()-start:.3f}s")
    return deepcopy(result)


def _run_worker(audio_path: str):

    audio_file = Path(audio_path).resolve()

    if not audio_file.is_file():
        raise FileNotFoundError("Audio file not found.")

    if not DIARIZATION_PYTHON.is_file():
        raise RuntimeError("Diarization Python environment not found.")



    process = subprocess.run(
        [
            str(DIARIZATION_PYTHON),
            str(Path(__file__).with_name("speaker_worker.py")),
            str(audio_file)
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=os.environ.copy()
    )

    if process.returncode != 0:
        raise RuntimeError(
            process.stderr[-4000:]
            or process.stdout[-4000:]
            or "Diarization process failed."
        )

    output = process.stdout.strip().splitlines()

    for line in reversed(output):

        try:
            return json.loads(line)

        except json.JSONDecodeError:
            continue

    raise RuntimeError("Could not read diarization results.")
