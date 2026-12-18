import { useCallback, useEffect, useRef, useState } from "react";
import { encodeWav, SAMPLE_RATE } from "./localVoiceWav";

const SERVICE = "http://127.0.0.1:8210";
const CHUNK_MS = 100;
const MAX_CHUNKS = 60_000 / CHUNK_MS;
const SILENCE_CHUNKS = 1_500 / CHUNK_MS;

type Phase = "idle" | "connecting" | "listening" | "thinking" | "speaking";

interface VoiceRun {
  controller: AbortController;
  sessionUrl?: string;
  context?: AudioContext;
  microphone?: MediaStream;
  capture?: AudioWorkletNode;
  chunks: Float32Array[];
  heardSpeech: boolean;
  loudChunks: number;
  quietChunks: number;
}


async function sendAudio(url: string, audio: ArrayBuffer, signal: AbortSignal) {
  const response = await fetch(url, {
    method: "POST", body: audio, headers: { "Content-Type": "audio/wav" }, signal
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(details?.error ?? "The local interviewer could not respond.");
  }
  return response.arrayBuffer();
}

export function LocalVoiceInterview({ allowed, onManageConsent }: { allowed: boolean; onManageConsent: () => void }) {
  const current = useRef<VoiceRun | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [heardSpeech, setHeardSpeech] = useState(false);
  const [message, setMessage] = useState("");
  const localBrowser = window.isSecureContext && ["localhost", "127.0.0.1"].includes(window.location.hostname) &&
    Boolean(navigator.mediaDevices?.getUserMedia) && typeof AudioWorkletNode === "function";

  const release = useCallback(() => {
    const run = current.current;
    if (!run) return;
    current.current = null;
    run.controller.abort();
    if (run.capture) {
      run.capture.port.onmessage = null;
      run.capture.disconnect();
    }
    run.microphone?.getTracks().forEach((track) => track.stop());
    void run.context?.close();
    if (run.sessionUrl) void fetch(run.sessionUrl, { method: "DELETE", keepalive: true }).catch(() => {});
  }, []);

  const stop = useCallback(() => {
    release();
    setPhase("idle");
    setHeardSpeech(false);
  }, [release]);

  useEffect(() => {
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      release();
    };
  }, [release, stop]);

  useEffect(() => { if (!allowed) stop(); }, [allowed, stop]);

  function listen(run: VoiceRun) {
    run.chunks = [];
    run.heardSpeech = false;
    run.loudChunks = 0;
    run.quietChunks = 0;
    setHeardSpeech(false);
    setPhase("listening");
    run.microphone?.getAudioTracks().forEach((track) => { track.enabled = true; });
    run.capture!.port.onmessage = ({ data: samples }: MessageEvent<Float32Array>) => {
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      const hasSound = rms > 0.012;
      run.chunks.push(samples);
      if (!run.heardSpeech) {
        run.loudChunks = hasSound ? run.loudChunks + 1 : 0;
        if (run.chunks.length > 5) run.chunks.shift();
        if (run.loudChunks >= 2) {
          run.heardSpeech = true;
          setHeardSpeech(true);
        }
      } else {
        run.quietChunks = hasSound ? 0 : run.quietChunks + 1;
        if (run.quietChunks >= SILENCE_CHUNKS || run.chunks.length >= MAX_CHUNKS) void finishAnswer(run);
      }
    };
  }

  async function finishAnswer(run: VoiceRun) {
    if (current.current !== run || !run.capture?.port.onmessage || !run.heardSpeech) return;
    run.capture.port.onmessage = null;
    run.microphone!.getAudioTracks().forEach((track) => { track.enabled = false; });
    const wav = encodeWav(run.chunks);
    run.chunks = [];
    setPhase("thinking");
    try {
      const signal = AbortSignal.any([run.controller.signal, AbortSignal.timeout(180_000)]);
      const reply = await sendAudio(`${run.sessionUrl}/audio`, wav, signal);
      const buffer = await run.context!.decodeAudioData(reply);
      if (current.current !== run) return;
      const player = run.context!.createBufferSource();
      player.buffer = buffer;
      player.connect(run.context!.destination);
      player.onended = () => {
        player.disconnect();
        if (current.current === run) listen(run);
      };
      setPhase("speaking");
      player.start();
    } catch (error) {
      if (current.current !== run) return;
      stop();
      setMessage(error instanceof Error ? error.message : "Voice interview interrupted.");
    }
  }

  async function start() {
    if (!allowed || !localBrowser || current.current) return;
    const controller = new AbortController();
    const run: VoiceRun = { controller, chunks: [], heardSpeech: false, loudChunks: 0, quietChunks: 0 };
    current.current = run;
    setMessage("");
    setPhase("connecting");
    try {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      run.context = context;
      await context.resume();
      const response = await fetch(`${SERVICE}/sessions`, {
        method: "POST", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
      }).catch(() => { throw new Error("Start the local voice service, then try again."); });
      if (!response.ok) throw new Error("The local interviewer is unavailable or busy.");
      const { id } = await response.json() as { id: string };
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("The local interviewer returned an invalid session.");
      run.sessionUrl = `${SERVICE}/sessions/${id}`;
      if (current.current !== run) {
        void fetch(run.sessionUrl, { method: "DELETE" }).catch(() => {});
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      if (current.current !== run) { stream.getTracks().forEach((track) => track.stop()); return; }
      run.microphone = stream;
      await context.audioWorklet.addModule(`${import.meta.env.BASE_URL}local-voice-capture.js`);
      if (current.current !== run) return;
      run.capture = new AudioWorkletNode(context, "local-voice-capture");
      context.createMediaStreamSource(stream).connect(run.capture);
      run.capture.connect(context.destination);
      listen(run);
    } catch (error) {
      if (current.current !== run) return;
      stop();
      setMessage(error instanceof Error ? error.message : "Could not start the voice interview.");
    }
  }

  const status: Record<Phase, string> = {
    idle: message, connecting: "Connecting to the local interviewer…", listening: "Listening. Speak, then pause to finish your turn.",
    thinking: "The local model is preparing a reply…", speaking: "The interviewer is speaking."
  };

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-labelledby="local-voice-title">
      <h2 id="local-voice-title" className="text-lg font-semibold text-slate-900">Local voice interview</h2>
      {!localBrowser ? <p>Open the app on localhost in a browser with microphone support.</p> : !allowed ? (
        <>
          <p>Allow microphone use in your consent settings to start.</p>
          <button type="button" className="primary-button" onClick={onManageConsent}>Open voice consent settings</button>
        </>
      ) : (
        <>
          {phase === "idle" ? (
            <>
              <p className="text-sm text-slate-600">Say hello to begin. The interviewer answers aloud on this computer.</p>
              <button type="button" className="primary-button" onClick={() => void start()}>Start local voice interview</button>
            </>
          ) : (
            <div className="flex flex-wrap gap-3">
              {phase === "listening" && heardSpeech && <button type="button" className="primary-button" onClick={() => {
                if (current.current) void finishAnswer(current.current);
              }}>Finish speaking</button>}
              <button type="button" className="rounded-lg border border-slate-300 px-4 py-2" onClick={stop}>End voice interview</button>
            </div>
          )}
          <p role="status" className="text-sm text-slate-700">{status[phase]}</p>
        </>
      )}
    </section>
  );
}
