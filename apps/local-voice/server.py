"""Loopback-only native audio interview service."""

import asyncio
import io
import logging
import os
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

# The server loads a downloaded checkpoint and never contacts the Hub.
os.environ["HF_HUB_OFFLINE"] = "1"

import soundfile as sf
import torch
from aiohttp import web
from huggingface_hub import snapshot_download
from liquid_audio import ChatState, LFM2AudioModel, LFM2AudioProcessor, LFMModality
from liquid_audio.detokenizer import LFM2AudioDetokenizer
from safetensors.torch import load_file
from transformers import Lfm2Config

MODEL_ID = "LiquidAI/LFM2.5-Audio-1.5B"
SYSTEM_PROMPT = (
    "Respond with interleaved text and audio. You are a software engineering interviewer. "
    "Speak in English. Start with one concise technical question about a project, "
    "debugging, algorithms, or system design. Listen to the candidate, then ask one specific "
    "follow-up based on their answer. Keep each reply brief. If asked to end, give short feedback."
)
MAX_TURNS = 12
MAX_SESSIONS = 3
SESSION_TTL = 20 * 60
SAMPLE_RATE = 16_000
MAX_SECONDS = 60
ALLOWED_ORIGINS = frozenset({"http://localhost:5173", "http://127.0.0.1:5173"})


class AudioInterviewer:
    def __init__(self):
        torch.set_num_threads(max(1, min(6, (os.cpu_count() or 2) // 2)))
        checkpoint = os.environ.get("LOCAL_VOICE_MODEL_DIR") or snapshot_download(
            MODEL_ID, local_files_only=True
        )
        self.processor = LFM2AudioProcessor.from_pretrained(checkpoint, device="cpu").eval()
        self.model = LFM2AudioModel.from_pretrained(checkpoint, device="cpu").eval()
        # Liquid Audio 1.3.0's processor detokenizer loader assumes CUDA.
        decoder_dir = Path(checkpoint) / "audio_detokenizer"
        config = Lfm2Config.from_pretrained(decoder_dir / "config.json")
        config.layer_types = ["full_attention" if layer == "sliding_attention" else layer for layer in config.layer_types]
        self.decoder = LFM2AudioDetokenizer(config).eval()
        self.decoder.load_state_dict(load_file(decoder_dir / "model.safetensors"))

    @torch.inference_mode()
    def new_chat(self):
        chat = ChatState(self.processor, dtype=next(self.model.parameters()).dtype)
        chat.new_turn("system")
        chat.add_text(SYSTEM_PROMPT)
        chat.end_turn()
        return chat

    @torch.inference_mode()
    def reply(self, chat, samples):
        chat.new_turn("user")
        chat.add_audio(torch.from_numpy(samples).unsqueeze(0), SAMPLE_RATE)
        chat.end_turn()
        chat.new_turn("assistant")

        text_tokens, audio_tokens, modalities = [], [], []
        for token in self.model.generate_interleaved(
            **chat, max_new_tokens=192, audio_temperature=1.0, audio_top_k=4
        ):
            if token.numel() == 1:
                text_tokens.append(token)
                modalities.append(LFMModality.TEXT)
            else:
                audio_tokens.append(token)
                modalities.append(LFMModality.AUDIO_OUT)

        spoken_tokens = audio_tokens
        if audio_tokens and torch.any(audio_tokens[-1] >= 2048):
            spoken_tokens = audio_tokens[:-1]
        if not spoken_tokens:
            raise RuntimeError("The local model produced no speech")

        waveform = self.decoder(torch.stack(spoken_tokens, 1).unsqueeze(0))
        chat.append(
            text=torch.stack(text_tokens, 1) if text_tokens else chat.text[:, :0],
            audio_out=torch.stack(audio_tokens, 1),
            modality_flag=torch.tensor(modalities),
        )
        chat.end_turn()
        output = io.BytesIO()
        sf.write(output, waveform[0].float().cpu().numpy(), 24_000, format="WAV", subtype="PCM_16")
        return output.getvalue()


@dataclass
class Conversation:
    chat: ChatState
    touched_at: float
    turns: int = 0


def read_audio(payload: bytes):
    try:
        with sf.SoundFile(io.BytesIO(payload)) as audio:
            if (
                audio.format != "WAV" or audio.subtype != "PCM_16" or audio.channels != 1
                or audio.samplerate != SAMPLE_RATE or not SAMPLE_RATE // 4 <= audio.frames <= SAMPLE_RATE * MAX_SECONDS
            ):
                raise ValueError("Expected a mono 16 kHz PCM WAV between 0.25 and 60 seconds")
            return audio.read(dtype="float32")
    except sf.LibsndfileError as exc:
        raise ValueError("Could not read microphone audio") from exc


@web.middleware
async def protect_loopback(request, handler):
    if request.host != "127.0.0.1:8210":
        raise web.HTTPForbidden()
    origin = request.headers.get("Origin")
    if origin and origin not in ALLOWED_ORIGINS:
        raise web.HTTPForbidden()
    if request.method == "OPTIONS":
        response = web.Response(status=204)
    else:
        try:
            response = await handler(request)
        except web.HTTPException as exc:
            response = web.json_response({"error": exc.text}, status=exc.status)
    response.headers["Cache-Control"] = "no-store"
    if origin:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Vary"] = "Origin"
    return response


def create_app(interviewer):
    conversations: dict[str, Conversation] = {}
    inference_lock = asyncio.Lock()

    async def health(_request):
        return web.json_response({"model": MODEL_ID, "status": "ready"})

    def discard_expired():
        now = time.monotonic()
        for key, conversation in list(conversations.items()):
            if now - conversation.touched_at >= SESSION_TTL:
                del conversations[key]

    async def prune_sessions(_app):
        async def sweep():
            while True:
                await asyncio.sleep(60)
                discard_expired()

        task = asyncio.create_task(sweep())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            conversations.clear()

    async def start(_request):
        discard_expired()
        if len(conversations) >= MAX_SESSIONS:
            raise web.HTTPServiceUnavailable(text="The local interviewer has no free sessions")
        session_id = uuid.uuid4().hex
        conversations[session_id] = Conversation(interviewer.new_chat(), time.monotonic())
        return web.json_response({"id": session_id}, status=201)

    async def respond(request):
        session_id = request.match_info["session_id"]
        if request.content_type != "audio/wav":
            raise web.HTTPUnsupportedMediaType(text="Send microphone audio as WAV")
        try:
            samples = read_audio(await request.read())
        except ValueError as exc:
            raise web.HTTPBadRequest(text=str(exc)) from exc

        if inference_lock.locked():
            raise web.HTTPServiceUnavailable(text="The local interviewer is busy. Try the answer again.")
        async with inference_lock:
            conversation = conversations.get(session_id)
            if not conversation or time.monotonic() - conversation.touched_at >= SESSION_TTL:
                conversations.pop(session_id, None)
                raise web.HTTPNotFound(text="Start a new voice interview")
            if conversation.turns >= MAX_TURNS:
                raise web.HTTPConflict(text="This voice interview reached its turn limit. Start another to continue.")
            try:
                reply = await asyncio.to_thread(interviewer.reply, conversation.chat, samples)
            except Exception:
                conversations.pop(session_id, None)
                logging.exception("Local audio inference failed")
                raise web.HTTPServiceUnavailable(text="The local model could not finish its reply. Start a new voice interview.") from None
            conversation.turns += 1
            conversation.touched_at = time.monotonic()
            return web.Response(body=reply, content_type="audio/wav")

    async def stop(request):
        conversations.pop(request.match_info["session_id"], None)
        return web.Response(status=204)

    app = web.Application(client_max_size=SAMPLE_RATE * MAX_SECONDS * 2 + 4096, middlewares=[protect_loopback])
    app.cleanup_ctx.append(prune_sessions)
    app.add_routes([
        web.get("/health", health),
        web.post("/sessions", start),
        web.post("/sessions/{session_id}/audio", respond),
        web.delete("/sessions/{session_id}", stop),
    ])
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    logging.info("Loading %s from the local cache", MODEL_ID)
    web.run_app(create_app(AudioInterviewer()), host="127.0.0.1", port=8210, access_log=None)
