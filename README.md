# AudioCloud

**A local workspace for reviewing recorded conversations**  
Anishka Sharma · Academic project · In development

Follow the waveform while reading a searchable transcript, name speakers and export the parts you need. AudioCloud combines a React interface with a FastAPI backend and a separate Python process for speaker analysis.

<p align="center">
  <img src=""C:\Users\Anish\Pictures\Screenshots\Screenshot 2026-12-26 160527.png"">
</p>

## Two ways to listen

If a speaker talks for three seconds in a 17-second clip, **Speech Only** joins their detected turns into a short WAV. **Preserve Timeline** keeps all 17 seconds and silences the gaps so timestamps still line up. Both modes select time ranges from the original mix. Overlapping voices can remain audible.

<p align="center">
  <img src=""C:\Users\Anish\Pictures\Screenshots\Screenshot 2026-12-26 160317.png"" width="48%">
  <img src=""C:\Users\Anish\Pictures\Screenshots\Screenshot 2026-12-26 160605.png"" width="48%">
</p>

## Features

| Workspace | Capabilities |
| --- | --- |
| Overview | Manage multiple recordings, inspect waveforms, duration, peak level, RMS and spectral centroid |
| Audio Lab | Trim, adjust speed and gain, reduce noise, enhance clarity and export WAV |
| Transcript Intelligence | Search word-timed transcripts, review speaker assignments and export TXT or SRT |
| Voice Atlas | Review speaker groups, edit names and compare voice similarity within a recording |

Case Explorer, Pattern Studio, Recording Compare and Evidence Vault are placeholders.

## Architecture

```mermaid
flowchart TD
  UI[React and TypeScript] --> API[FastAPI]
  API --> A[Librosa waveform and metrics]
  API --> B[FFmpeg editing]
  API --> C[faster-whisper word timestamps]
  API --> D[Speaker worker]
  D --> E[Pyannote speech regions]
  E --> F[SpeechBrain ECAPA clustering]
  F --> G[Voice Atlas and segment exports]
  C --> H[Timestamp alignment]
  F --> H
  H --> I[Speaker-labelled transcript]
```

Whisper uses the base model with CPU INT8 inference. The worker converts audio to 16 kHz mono, skips regions shorter than 0.8 seconds and groups embeddings by cosine similarity. The API caches up to 32 diarization results in memory. Speaker labels are estimates. Short turns can be missed and similarity scores cannot establish identity.

## Run locally on Windows

Use PowerShell from the repository root. Install Node.js 22.14+ or 24, Python 3.13 for the API, Python 3.12 for the worker and a shared FFmpeg build with its DLLs. Add the FFmpeg bin folder to PATH or set FFMPEG_BINARY in backend/.env to the full path to ffmpeg.exe.

**1. API and audio editing**

```powershell
Set-Location backend
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

**2. Speaker analysis and transcripts** (same terminal, still in backend)

```powershell
py -3.12 -m venv .diarization_env
.\.diarization_env\Scripts\python.exe -m pip install -r requirements-diarization.txt
.\.diarization_env\Scripts\python.exe -m pip check
```

Accept the access conditions for [community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) and enter a Hugging Face read token in the local backend/.env as HF_TOKEN. Keep it private. Initial downloads require internet access, including [ECAPA](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb). Use compatible builds of torch, torchaudio, TorchCodec and FFmpeg. The worker requirements are ranges, not a tested lockfile.

The transcript endpoint also runs diarization. To try just uploading, analysis and editing, skip step 2.

**3. Start the API** (from backend)

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

**4. Start the web app** (second terminal from repository root)

```powershell
Set-Location frontend
npm ci
npm run dev -- --port 5173 --strictPort
```

Open http://localhost:5173 and check http://127.0.0.1:8000/docs for the API. The upload limit is 50 MiB per file. Use a short WAV for the first run. The app also accepts MP3, FLAC, M4A, OGG and AAC subject to decoder support.

## Checks and limitations

From frontend run `npm run build`. From backend run `.\.venv\Scripts\python.exe -m unittest -v test_local` with FFmpeg on PATH. The tests generate a tone, check upload validation, waveform analysis and a one-second WAV edit, and use simulated speaker timestamps to check both export modes. They do not evaluate speech recognition or speaker accuracy.

This is a local prototype without authentication. Keep the API on localhost and use recordings you have permission to process. Uploaded files and speaker exports persist in backend/uploads and backend/isolated_audio until removed manually. Restart the API to clear its in-memory cache. Do not commit these folders, tokens or recordings.
