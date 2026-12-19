import io
import unittest
import wave
from itertools import repeat
from threading import Event

import torch
from aiohttp.test_utils import TestClient, TestServer

from server import AudioInterviewer, CLOSING_AUDIO, FOLLOW_UP_AUDIO, INTRO_AUDIO, MAX_TURNS, create_app, normalize_reply, read_audio


class FakeInterviewer:
    device = "cpu"

    def __init__(self):
        self.directions = []

    def new_chat(self):
        return object()

    def open_interview(self, _chat):
        return INTRO_AUDIO

    def reply(self, _chat, _samples, direction, _complete, _cancelled):
        self.directions.append(direction)
        return INTRO_AUDIO


class IncompleteModel:
    def generate_interleaved(self, *, max_new_tokens, **_kwargs):
        return repeat(torch.zeros(8, dtype=torch.long), max_new_tokens)


class RecordedChat(dict):
    def __init__(self):
        super().__init__()
        self.messages = []

    def new_turn(self, role):
        self.messages.append(role)

    def add_text(self, text):
        self.messages.append(text)

    def add_audio(self, _wave, _sample_rate):
        self.messages.append("audio")

    def end_turn(self):
        self.messages.append("end")


class VoiceInterviewTest(unittest.IsolatedAsyncioTestCase):
    def test_quiet_reply_is_boosted_without_changing_length_or_clipping(self):
        waveform = torch.full((24000,), 0.04)
        waveform[0] = 0.5
        normalized = normalize_reply(waveform)
        self.assertEqual(len(normalized), len(waveform))
        self.assertGreater(float(normalized[1]), 0.04)
        self.assertLessEqual(float(abs(normalized).max()), 0.851)
        self.assertIsNone(normalize_reply(torch.zeros(24000)))

    def test_reply_limit_uses_complete_audio_and_keeps_chat(self):
        interviewer = AudioInterviewer.__new__(AudioInterviewer)
        interviewer.model = IncompleteModel()
        chat = RecordedChat()
        samples = torch.zeros(16_000).numpy()
        with self.assertLogs(level="WARNING"):
            self.assertEqual(interviewer.reply(chat, samples, "Next question"), FOLLOW_UP_AUDIO)
            self.assertEqual(interviewer.reply(chat, samples, "Finish", complete=True), CLOSING_AUDIO)
        self.assertEqual(chat.messages.count("audio"), 2)
        self.assertEqual(chat.messages.count("assistant"), 2)
        self.assertEqual(chat.messages[-1], "end")

    def test_cancelled_generation_and_long_introduction(self):
        fixture = io.BytesIO()
        with wave.open(fixture, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
            wav.writeframes(b"\0" * (61 * 32000))
        samples = read_audio(fixture.getvalue())
        self.assertEqual(len(samples), 61 * 16000)

        interviewer = AudioInterviewer.__new__(AudioInterviewer)
        interviewer.model = IncompleteModel()
        cancelled = Event()
        cancelled.set()
        self.assertIsNone(interviewer.reply(RecordedChat(), samples, "Next question", cancelled=cancelled))

    async def test_intro_then_resume_topics_and_spoken_completion(self):
        interviewer = FakeInterviewer()
        headers = {"Host": "127.0.0.1:8210"}
        async with TestClient(TestServer(create_app(interviewer))) as client:
            response = await client.post(
                "/sessions", headers=headers,
                json={"projects": ["Scheduler", "Dashboard"], "topics": ["Python", "Postgres"]},
            )
            self.assertEqual(response.status, 201)
            path = f"/sessions/{(await response.json())['id']}"
            audio_headers = {**headers, "Content-Type": "audio/wav"}
            # The bundled intro is 24 kHz. Submit a one-second 16 kHz PCM fixture.
            fixture = io.BytesIO()
            with wave.open(fixture, "wb") as wav:
                wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                wav.writeframes(b"\0" * 32000)
            response = await client.post(f"{path}/audio", headers=audio_headers, data=fixture.getvalue())
            self.assertEqual(response.status, 409)
            response = await client.post(f"{path}/opening", headers=headers)
            self.assertEqual(await response.read(), INTRO_AUDIO)
            response = await client.post(f"{path}/opening", headers=headers)
            self.assertEqual(response.status, 409)
            for turn in range(MAX_TURNS):
                response = await client.post(f"{path}/audio", headers=audio_headers, data=fixture.getvalue())
                self.assertEqual(response.status, 200)
                self.assertEqual(await response.read(), INTRO_AUDIO)
                self.assertEqual(response.headers.get("X-Interview-Complete"), "true" if turn == MAX_TURNS - 1 else None)

        for direction, topic in zip(interviewer.directions, ["Scheduler", "Dashboard", "Python", "Postgres"]):
            self.assertIn(topic, direction)
        self.assertIn("the candidate just mentioned", interviewer.directions[4])
        self.assertIn("Do not ask another question", interviewer.directions[-1])
