# Local voice interview handoff

After signing in as a candidate, choose an analyzed resume under **My resume**, then open **Interview practice** to reach **Local voice**. Grant microphone consent and select **Start local voice interview**. A bundled audio clip asks for a brief introduction. The microphone starts listening after playback, and a pause submits each spoken answer automatically. **Replay question** plays the current question again and restarts listening afterward. **Finish speaking** submits the current recording if the pause is missed. Select **End voice interview** to stop and release the microphone.

Generated replies are level-matched using voiced portions of the waveform and limited to avoid clipping. The browser uses the output device's default sample rate for playback and a separate 16 kHz microphone context for model input.

The browser sends extracted project names and topic labels to the loopback service at session start. The service prioritizes projects, groups skill labels into the remaining question slots, and asks the model to use each spoken answer when formulating the next question. It ends with brief spoken feedback. The plan schedules topic prompts within a 12-answer limit. Actual question coverage depends on what the model says. Each spoken answer can be up to 120 seconds. Reply generation has a 1,000-token ceiling and no elapsed-time cutoff. If generation hits the token ceiling without a complete audio reply, the service plays a bundled follow-up and keeps the session open. At the final turn it uses a bundled closing instead.

## Model and audio path

The selected pretrained model is **Liquid AI LFM2.5-Audio-1.5B** with CPU inference as the initial target. The browser uses `getUserMedia` and an AudioWorklet to collect mono PCM. It sends each turn as a 16 kHz WAV to a loopback service at `127.0.0.1:8210`. The service passes the waveform directly to the model and uses interleaved generation and native audio decoding to return a 24 kHz WAV. The implementation contains no candidate transcription step, cloud inference call, or training step. [Liquid AI model card](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B)

- [`apps/local-voice/server.py`](../apps/local-voice/server.py) handles local model loading, sessions, and WAV input and output. [`requirements.txt`](../apps/local-voice/requirements.txt) lists the runtime dependencies.
- [`LocalVoiceInterview.tsx`](../apps/web/src/features/interview/LocalVoiceInterview.tsx) handles microphone consent, capture, turn submission, and playback. [`local-voice-capture.js`](../apps/web/public/local-voice-capture.js) and [`localVoiceWav.ts`](../apps/web/src/features/interview/localVoiceWav.ts) capture and encode the audio.
- [`localVoiceWav.test.ts`](../apps/web/src/features/interview/localVoiceWav.test.ts) covers WAV encoding. [`app.spec.ts`](../apps/web/e2e/app.spec.ts) adds a browser check for the signed-in voice entry point.

## Verification and blockers

On Windows, the current workspace passed TypeScript typechecking, the production build, and all 39 Node unit tests. All 13 API integration tests passed with the mock AI provider and local coding runner. The AI service suite passed 33 tests and skipped one. All seven Playwright checks passed with the mock provider and a separately seeded PostgreSQL schema, including the local voice entry point and the company-grounded interview's accessibility check.

The isolated Windows Python 3.13 environment has CPU PyTorch and the local voice dependencies installed. The main checkpoint matched its published SHA-256. The service loaded the checkpoint from the local cache in offline mode and reported ready.

Chromium verified that the default voice screen opens without a typed answer field or transcript and that two simulated microphone answers are sent automatically after pauses. A loopback route test verified that the introduction precedes answers, resume topics are scheduled, and the last reply marks the session complete. The bundled mono 24 kHz introduction eliminates model generation on startup. Physical microphone behavior remains to be checked.

### Windows startup

From the repository root, with the main API and AI service already running, start Vite on the origin allowed by the local voice service.

```powershell
npm.cmd run dev --workspace=@interviewer/web -- --host 127.0.0.1 --strictPort
```

In another terminal, start the voice service after installing its dependencies and downloading the checkpoint.

```powershell
apps/local-voice/.venv/Scripts/python.exe apps/local-voice/server.py
```

Wait for `http://127.0.0.1:8210/health` to return `ready`, then open **Interview practice → Local voice** at `http://localhost:5173`.

### RTX 3050 acceleration

The CUDA-enabled PyTorch runtime for this Windows workspace is installed in `apps/local-voice/.venv/cuda-runtime`. The CUDA option runs model generation on the GPU while keeping audio preprocessing, conversation state, and waveform decoding on the CPU.

```powershell
$env:LOCAL_VOICE_DEVICE = "cuda"
$cudaRuntime = (Resolve-Path apps/local-voice/.venv/cuda-runtime).Path
$env:PYTHONPATH = if ($env:PYTHONPATH) { "$cudaRuntime;$env:PYTHONPATH" } else { $cudaRuntime }
apps/local-voice/.venv/Scripts/python.exe apps/local-voice/server.py
```

Check for `"device": "cuda"` in the health response. To use CPU mode, start the service without the CUDA startup settings.

| Benchmark on the same machine | CPU | RTX 3050 Laptop GPU |
| :-- | --: | --: |
| Load model after imports | 62.7 s | 18.1 s |
| Generate opening question before bundled introduction | 92.0 s | 53.1 s |
| Respond to spoken answer | 150.1 s | 73.1 s |

Both runs used the same opening prompt, spoken answer fixture, and generation settings. The GPU run used nearly the entire 4 GB of dedicated VRAM during sampling. The PyTorch CUDA allocator reported a 5,928 MiB peak allocation across model loading and inference, so the dedicated capacity alone does not describe this run's memory use.

With the bundled introduction and the earlier shorter generation budget, a GPU loopback test returned opening audio in under 0.1 seconds and replied to two synthesized answers in 47.0 and 43.7 seconds. With the current generation limit, timing depends on speech length and available GPU resources.

## Next steps

1. Send real spoken input through the browser, listen to the model-generated WAV reply, and repeat for at least two turns.
2. Verify that playback ends before listening resumes and that ending the session releases the microphone.
