
from pathlib import Path
from uuid import uuid4
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from mutagen import File as MutagenFile

from services.audio_loader import load_audio
from services.audio_analysis import analyze_audio
from services.transcription import transcribe_audio
from services.diarization import diarize_audio
from services.speaker_isolation import isolate_speaker

app = FastAPI(
    title="AudioCloud API",
    description="AI-powered audio analysis platform",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = Path(__file__).parent / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

SUPPORTED_EXTENSIONS = {
    ".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"
}

MAX_FILE_SIZE = 50 * 1024 * 1024


@app.get("/")
def home():
    return {
        "message": "Welcome to AudioCloud API",
        "status": "running"
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "AudioCloud Backend"
    }


def get_audio_path(saved_name: str):
    saved_name = saved_name.strip()

    # Remove accidental surrounding quotation marks.
    if len(saved_name) >= 2:
        if saved_name[0] == saved_name[-1] and saved_name[0] in {"'", '"'}:
            saved_name = saved_name[1:-1]

    if not saved_name or Path(saved_name).name != saved_name:
        raise HTTPException(status_code=400, detail="Invalid filename.")

    audio_path = UPLOAD_DIR / saved_name

    if not audio_path.is_file():
        raise HTTPException(status_code=404, detail="Uploaded audio file not found.")

    return audio_path


@app.post("/api/audio/upload")
async def upload_audio(file: UploadFile = File(...)):
    original_name = file.filename or "audio_file"
    extension = Path(original_name).suffix.lower()

    if extension not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Unsupported audio format.")

    saved_name = f"{uuid4().hex}{extension}"
    saved_path = UPLOAD_DIR / saved_name
    file_size = 0

    try:
        with saved_path.open("wb") as output:
            while True:
                chunk = await file.read(1024 * 1024)

                if not chunk:
                    break

                file_size += len(chunk)

                if file_size > MAX_FILE_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail="File is too large. Maximum size is 50 MB."
                    )

                output.write(chunk)

    except Exception:
        saved_path.unlink(missing_ok=True)
        raise

    finally:
        await file.close()

    metadata = {
        "duration_seconds": None,
        "sample_rate": None,
        "channels": None,
        "bitrate": None
    }

    try:
        audio = MutagenFile(saved_path)

        if audio is not None and audio.info is not None:
            info = audio.info
            metadata["duration_seconds"] = getattr(info, "length", None)
            metadata["sample_rate"] = getattr(info, "sample_rate", None)
            metadata["channels"] = getattr(info, "channels", None)
            metadata["bitrate"] = getattr(info, "bitrate", None)

    except Exception:
        pass

    return {
        "message": "Audio uploaded successfully",
        "file": {
            "original_name": original_name,
            "saved_name": saved_name,
            "format": extension.lstrip("."),
            "size_bytes": file_size,
            "size_mb": round(file_size / (1024 * 1024), 2)
        },
        "metadata": metadata
    }


@app.post("/api/audio/analyze/{saved_name}")
def analyze_uploaded_audio(saved_name: str):
    audio_path = get_audio_path(saved_name)

    try:
        audio, sample_rate = load_audio(str(audio_path))
        results = analyze_audio(audio, sample_rate)

        return {
            "message": "Audio analysis completed successfully",
            "file": saved_name,
            "analysis": results
        }

    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Audio file not found.")

    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))

    except Exception:
        raise HTTPException(
            status_code=422,
            detail="Could not decode or analyze this audio file."
        )



@app.post("/api/audio/transcribe/{saved_name}")
def transcribe_uploaded_audio(saved_name: str):
    audio_path = get_audio_path(saved_name)

    try:
        transcription = transcribe_audio(str(audio_path))
        diarization = diarize_audio(str(audio_path))

        diarization_segments = diarization.get("segments", [])

        for transcript_segment in transcription.get("segments", []):
            transcript_start = transcript_segment["start"]
            transcript_end = transcript_segment["end"]

            best_speaker = None
            best_overlap = 0

            for speaker_segment in diarization_segments:
                overlap = max(
                    0,
                    min(transcript_end, speaker_segment["end"])
                    - max(transcript_start, speaker_segment["start"])
                )

                if overlap > best_overlap:
                    best_overlap = overlap
                    best_speaker = speaker_segment["speaker"]

            transcript_segment["speaker"] = best_speaker

            for word in transcript_segment.get("words", []):
                word_start = word["start"]
                word_end = word["end"]

                word_speaker = None
                word_best_overlap = 0

                for speaker_segment in diarization_segments:
                    overlap = max(
                        0,
                        min(word_end, speaker_segment["end"])
                        - max(word_start, speaker_segment["start"])
                    )

                    if overlap > word_best_overlap:
                        word_best_overlap = overlap
                        word_speaker = speaker_segment["speaker"]

                word["speaker"] = word_speaker

        return {
            "message": "Transcription and speaker identification completed successfully",
            "file": saved_name,
            "transcription": transcription,
            "diarization": diarization
        }

    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail="Audio file not found."
        )

    except Exception as error:
        print(f"Transcription error: {error}")

        raise HTTPException(
            status_code=500,
            detail="Audio transcription failed. Check backend logs."
        )

@app.post("/api/audio/diarize/{saved_name}")
def diarize_uploaded_audio(saved_name: str):
    audio_path = get_audio_path(saved_name)

    try:
        results = diarize_audio(str(audio_path))

        return {
            "message": "Speaker diarization completed successfully",
            "file": saved_name,
            "diarization": results
        }

    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail="Audio file not found."
        )

    except Exception as error:
        print(f"Diarization error: {error}")

        raise HTTPException(
            status_code=500,
            detail="Speaker diarization failed. Check backend logs."
        )

@app.post("/api/audio/isolate/{saved_name}")
def isolate_uploaded_speaker(saved_name: str, speaker_id: str, mode: str = "speech"):

    audio_path = get_audio_path(saved_name)

    try:
        result = isolate_speaker(str(audio_path), speaker_id, mode=mode)

        return {
            "message": "Speaker isolation completed successfully",
            "file": saved_name,
            "isolation": result
        }

    except FileNotFoundError:
        raise HTTPException(
            status_code=404,
            detail="Audio file not found."
        )

    except ValueError as error:
        raise HTTPException(
            status_code=422,
            detail=str(error)
        )

    except Exception as error:
        print(f"Speaker isolation error: {error}")

        raise HTTPException(
            status_code=500,
            detail="Speaker isolation failed. Check backend logs."
        )


@app.get("/api/audio/isolated/{filename}")
def get_isolated_audio(filename: str):

    if not filename.startswith("isolated_") or Path(filename).name != filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid isolated audio filename."
        )

    output_path = (
        Path(__file__).parent / "isolated_audio" / filename
    )

    if not output_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Isolated audio file not found."
        )

    return FileResponse(
        path=output_path,
        media_type="audio/wav",
        filename=filename
    )


# Audio Lab 2.0 - render an independent WAV, leaving the upload untouched.
import subprocess
import shutil
import tempfile
import wave
import os
from fastapi import BackgroundTasks
from pydantic import BaseModel, Field


class EditSettings(BaseModel):
    start: float = Field(0, ge=0, le=86400)
    end: float | None = Field(None, gt=0, le=86400)
    speed: float = Field(1, ge=0.5, le=2)
    gain: float = Field(0, ge=-24, le=12)
    noise: int = Field(0, ge=0, le=20)
    clarity: bool = False


@app.post("/api/audio/edit/{saved_name}")
def render_edit(saved_name: str, settings: EditSettings, background_tasks: BackgroundTasks):
    source = get_audio_path(saved_name)
    if settings.end is not None and settings.end <= settings.start:
        raise HTTPException(422, "End must be later than start.")
    binary = shutil.which(os.getenv("FFMPEG_BINARY") or "ffmpeg")
    if not binary:
        raise HTTPException(503, "FFmpeg was not found. Set FFMPEG_BINARY to the full executable path in backend/.env and restart.")
    filters = [f"atrim=start={settings.start}" +
               (f":end={settings.end}" if settings.end is not None else ""), "asetpts=PTS-STARTPTS"]
    if settings.noise:
        filters.append(f"afftdn=nr={settings.noise}:nf=-40")
    if settings.clarity:
        filters += ["highpass=f=85", "equalizer=f=3000:t=q:w=1:g=3"]
    if settings.speed != 1:
        filters.append(f"atempo={settings.speed}")
    if settings.gain:
        filters.append(f"volume={settings.gain}dB")
    if settings.gain > 0 or settings.clarity or settings.speed != 1 or settings.noise:
        filters.append("alimiter=limit=0.97:level=false:latency=true")
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as temp:
        output = Path(temp.name)
    try:
        subprocess.run([binary, "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file",
                        "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1",
                        "-af", ",".join(filters), "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le",
                        "-fs", "268435456", str(output)], check=True, timeout=300,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if output.stat().st_size >= 268435456:
            raise HTTPException(413, "Output too large. Select a shorter range.")
        with wave.open(str(output), "rb") as wav:
            if not wav.getnframes():
                raise HTTPException(422, "No audio in this range. Adjust the trim points.")
        background_tasks.add_task(output.unlink, missing_ok=True)
        return FileResponse(output, media_type="audio/wav", filename="edited.wav", background=background_tasks)
    except Exception as exc:
        output.unlink(missing_ok=True)
        if isinstance(exc, HTTPException):
            raise
        if isinstance(exc, subprocess.TimeoutExpired):
            raise HTTPException(504, "Processing exceeded five minutes. Try a shorter clip.") from exc
        raise HTTPException(422, "Could not render audio. Check the source, trim range and FFmpeg installation.") from exc
