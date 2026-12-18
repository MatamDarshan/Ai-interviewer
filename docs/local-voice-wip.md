# Local voice interview handoff

This branch captures the unfinished local voice implementation from `c1ebdcc`. Open **Interview practice → Local voice** after signing in as a candidate. The voice interface requires microphone consent. Text and coding practice use their existing flow.

## Model and audio path

The selected pretrained model is **Liquid AI LFM2.5-Audio-1.5B** with CPU inference as the initial target. The browser uses `getUserMedia` and an AudioWorklet to collect mono PCM. It sends each turn as a 16 kHz WAV to a loopback service at `127.0.0.1:8210`. The service passes the waveform directly to the model and uses interleaved generation and native audio decoding to return a 24 kHz WAV. The implementation contains no candidate transcription step, cloud inference call, or training step. [Liquid AI model card](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B)

- [`apps/local-voice/server.py`](../apps/local-voice/server.py) handles local model loading, sessions, and WAV input and output. [`requirements.txt`](../apps/local-voice/requirements.txt) lists the runtime dependencies.
- [`LocalVoiceInterview.tsx`](../apps/web/src/features/interview/LocalVoiceInterview.tsx) handles microphone consent, capture, turn submission, and playback. [`local-voice-capture.js`](../apps/web/public/local-voice-capture.js) and [`localVoiceWav.ts`](../apps/web/src/features/interview/localVoiceWav.ts) capture and encode the audio.
- [`localVoiceWav.test.ts`](../apps/web/src/features/interview/localVoiceWav.test.ts) covers WAV encoding. [`app.spec.ts`](../apps/web/e2e/app.spec.ts) adds a browser check for the signed-in voice entry point.

## Verification and blockers

Before the audio-native rewrite, the app was running locally and the prior implementation passed 43 Node unit tests, 34 Python tests, 13 API integration tests, and 7 browser tests. Those runs included local fixes outside this branch. The browser tests used the prior voice flow. TypeScript typechecking passed after work on the rewrite began. The subsequent production build and test sequence was interrupted, so the final branch build and its new tests remain unverified.

Installation of the isolated Python 3.13 CPU runtime and download of the pretrained checkpoint were interrupted. The local voice server was not started with loaded weights. Real microphone input, native model inference, and audible playback through the revised flow have not been verified.

## Next steps

1. Complete the Python 3.13 environment, install CPU PyTorch and `apps/local-voice/requirements.txt`, and finish downloading the official checkpoint. Load it from the local cache or set `LOCAL_VOICE_MODEL_DIR` to the completed checkpoint directory.
2. Start `apps/local-voice/server.py` and check its loopback `/health` endpoint. Run the final build, unit checks, and browser suite.
3. Send real spoken input through the browser, listen to the model-generated WAV reply, and repeat for at least two turns. Verify that playback ends before listening resumes and that ending the session releases the microphone. Record actual CPU latency and any device limitations.
