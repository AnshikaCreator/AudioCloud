
import os
import sys
import json
import subprocess
import tempfile
import shutil

from pathlib import Path

ffmpeg_exe = shutil.which(os.getenv("FFMPEG_BINARY") or "ffmpeg")
if not ffmpeg_exe:
    raise RuntimeError("Install FFmpeg or set FFMPEG_BINARY in backend/.env.")
if os.name == "nt":
    dll_dir = os.add_dll_directory(str(Path(ffmpeg_exe).resolve().parent))

import numpy as np
import soundfile as sf
import torch
import torch.nn.functional as F


from pyannote.audio import Pipeline
from speechbrain.inference.speaker import EncoderClassifier
from speechbrain.utils.fetching import LocalStrategy


audio_path = sys.argv[1]

BACKEND_DIR = Path(sys.argv[1]).resolve().parent.parent

ECAPA_MODEL_DIR = (
    BACKEND_DIR
    / "pretrained_models"
    / "spkrec-ecapa-voxceleb"
)

token = os.environ.get("HF_TOKEN")

if not token:
    raise RuntimeError("HF_TOKEN is missing from the environment.")


# Convert input audio to a consistent WAV format.
fd, temp_wav = tempfile.mkstemp(suffix=".wav")
os.close(fd)

try:
    conversion = subprocess.run(
        [
            ffmpeg_exe,
            "-y",
            "-i", audio_path,
            "-vn",
            "-ac", "1",
            "-ar", "16000",
            "-c:a", "pcm_s16le",
            temp_wav
        ],
        capture_output=True,
        text=True
    )

    if conversion.returncode != 0:
        raise RuntimeError(
            "Audio conversion failed: " + conversion.stderr[-2000:]
        )

    audio, sr = sf.read(
        temp_wav,
        dtype="float32"
    )

finally:
    if os.path.exists(temp_wav):
        os.remove(temp_wav)


if audio.ndim == 2:
    audio = audio.mean(axis=1)


# Load Pyannote.
print("Loading Pyannote...", flush=True)

pyannote = Pipeline.from_pretrained(
    "pyannote/speaker-diarization-community-1",
    token=token
)


# Load ECAPA-TDNN.
print("Loading ECAPA-TDNN...", flush=True)

ecapa = EncoderClassifier.from_hparams(
    source="speechbrain/spkrec-ecapa-voxceleb",
    savedir=str(ECAPA_MODEL_DIR),
    run_opts={"device": "cpu"},
    local_strategy=LocalStrategy.COPY
)


# Detect speech regions.
print("Detecting speech regions...", flush=True)

waveform = torch.from_numpy(
    audio.astype(np.float32)
).unsqueeze(0)

result = pyannote({
    "waveform": waveform,
    "sample_rate": sr
})

annotation = result.speaker_diarization

regions = []

for segment, track, speaker in annotation.itertracks(
    yield_label=True
):
    duration = segment.end - segment.start

    if duration < 0.8:
        continue

    regions.append({
        "start": segment.start,
        "end": segment.end,
        "duration": duration
    })


print(
    "Detected speech regions:",
    len(regions),
    flush=True
)


# Extract ECAPA embeddings.
embeddings = []

for index, region in enumerate(regions):

    clip = audio[
        int(region["start"] * sr):
        int(region["end"] * sr)
    ]

    if len(clip) == 0:
        continue

    clip_tensor = torch.from_numpy(
        clip.astype(np.float32)
    ).unsqueeze(0)

    with torch.inference_mode():
        embedding = ecapa.encode_batch(clip_tensor)

    region["embedding"] = embedding.reshape(1, -1)

    embeddings.append(region)

    print(
        f"Processed region {index + 1}: "
        f"{region['start']:.2f}s - {region['end']:.2f}s",
        flush=True
    )


# Cluster speakers using cosine similarity.
similarity_threshold = 0.25

clusters = []

for region in embeddings:

    assigned = False

    for cluster in clusters:

        similarities = [
            F.cosine_similarity(
                region["embedding"],
                member["embedding"]
            ).item()
            for member in cluster
        ]

        average_similarity = (
            sum(similarities) / len(similarities)
        )

        if average_similarity >= similarity_threshold:
            cluster.append(region)
            assigned = True
            break

    if not assigned:
        clusters.append([region])


# Convert clusters into API response.
speakers = [
    f"SPEAKER_{index:02d}"
    for index in range(len(clusters))
]

segments = []

for speaker_index, cluster in enumerate(clusters):

    speaker_name = f"SPEAKER_{speaker_index:02d}"

    for region in cluster:

        segments.append({
            "start": round(region["start"], 3),
            "end": round(region["end"], 3),
            "speaker": speaker_name
        })


segments.sort(key=lambda item: item["start"])


# Keep embeddings in the worker. Only pairwise scores leave this process.
centroids = []
for cluster in clusters:
    vectors = np.stack([r["embedding"].detach().cpu().numpy().reshape(-1) for r in cluster])
    vectors /= np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
    center = vectors.mean(axis=0)
    norm = np.linalg.norm(center)
    centroids.append(center / norm if norm > 1e-8 and sum(r["duration"] for r in cluster) >= 3 else None)
similarity = [
    [None if a is None or b is None else round(float(np.clip(a @ b, -1, 1)), 4)
     for b in centroids] for a in centroids
]

print(
    json.dumps({
        "speakers": speakers,
        "similarity": similarity,
        "speaker_count": len(speakers),
        "segments": segments
    }),
    flush=True
)
