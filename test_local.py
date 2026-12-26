"""Offline tests. Run from backend with python -m unittest -v test_local."""
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
import main
from services import speaker_isolation as extraction


class AudioTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.wav = self.root / "tone.wav"
        sf.write(self.wav, .2 * np.sin(np.arange(32000) * .1), 16000)

    def test_modes(self):
        turns = {"speakers": ["A"], "segments": [
            {"start": .25, "end": .75, "speaker": "A"},
            {"start": 1, "end": 1.5, "speaker": "A"}]}
        with patch.object(extraction, "diarize_audio", return_value=turns), patch.object(extraction, "ISOLATED_DIR", self.root):
            for mode, size in [("speech", 16000), ("timeline", 32000)]:
                result = extraction.isolate_speaker(str(self.wav), "A", mode)
                audio, rate = sf.read(self.root / result["filename"])
                self.assertEqual(len(audio), size)
                self.assertTrue(np.any(audio))
                if mode == "timeline":
                    self.assertFalse(np.any(audio[:4000]))

    def test_api(self):
        with patch.object(main, "UPLOAD_DIR", self.root), TestClient(main.app) as client:
            self.assertEqual(client.get("/health").status_code, 200)
            url = "/api/audio/"
            self.assertEqual(client.post(url+"upload", files={"file": ("x.txt", b"x")}).status_code, 400)
            uploaded = client.post(url+"upload", files={"file": ("x.wav", self.wav.read_bytes())})
            name = uploaded.json()["file"]["saved_name"]
            self.assertEqual(client.post(url+"analyze/"+name).status_code, 200)
            edit = client.post(url+"edit/"+name, json={"start": 0, "end": 1})
            self.assertEqual(edit.status_code, 200, edit.content[:200])
            self.assertEqual(sf.info(io.BytesIO(edit.content)).frames, 44100)
