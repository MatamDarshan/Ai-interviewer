import { useCallback, useEffect, useRef, useState } from "react";
import type { ResumeDetailDto } from "@interviewer/shared-contracts";
import { encodeWav, SAMPLE_RATE } from "./localVoiceWav";

const SERVICE = "http://127.0.0.1:8210";
const CHUNK_MS = 100;
const MAX_CHUNKS = 120_000 / CHUNK_MS;
const SILENCE_CHUNKS = 1_500 / CHUNK_MS;
const MIN_SPEECH_RMS = 0.014;
const MIN_CONTINUED_SPEECH_RMS = 0.010;

type Phase = "idle" | "connecting" | "listening" | "thinking" | "speaking";

interface VoiceRun {
  controller: AbortController;
  sessionUrl?: string;
  context?: AudioContext;
  playbackContext?: AudioContext;
  microphone?: MediaStream;
  capture?: AudioWorkletNode;
  lastQuestion?: AudioBuffer;
  chunks: Float32Array[];
  heardSpeech: boolean;
  loudChunks: number;
  quietChunks: number;
  noiseFloor: number;
}


async function requestReply(url: string, signal: AbortSignal, audio?: ArrayBuffer) {
  const response = await fetch(url, {
    method: "POST", body: audio, headers: audio ? { "Content-Type": "audio/wav" } : undefined, signal
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(details?.error ?? "The local interviewer could not respond.");
  }
  return { audio: await response.arrayBuffer(), complete: response.headers.get("X-Interview-Complete") === "true" };
}

export function LocalVoiceInterview({ allowed, resume, resumeLoading, onManageConsent }: {
  allowed: boolean;
  resume: ResumeDetailDto | null;
  resumeLoading: boolean;
  onManageConsent: () => void;
}) {
  const current = useRef<VoiceRun | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [canFinish, setCanFinish] = useState(false);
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
    void run.playbackContext?.close();
    if (run.sessionUrl) void fetch(run.sessionUrl, { method: "DELETE", keepalive: true }).catch(() => {});
  }, []);

  const stop = useCallback(() => {
    release();
    setPhase("idle");
    setCanFinish(false);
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
    setCanFinish(false);
    setPhase("listening");
    run.microphone?.getAudioTracks().forEach((track) => { track.enabled = true; });
    run.capture!.port.onmessage = ({ data: samples }: MessageEvent<Float32Array>) => {
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      run.chunks.push(samples);
      if (run.chunks.length === 3) setCanFinish(true);
      if (!run.heardSpeech) {
        const hasSound = rms > Math.max(MIN_SPEECH_RMS, run.noiseFloor * 3);
        if (!hasSound) run.noiseFloor = Math.min(0.02, run.noiseFloor * 0.9 + rms * 0.1);
        run.loudChunks = hasSound ? run.loudChunks + 1 : 0;
        if (run.loudChunks >= 3) {
          run.heardSpeech = true;
          run.chunks = run.chunks.slice(-5);
        }
      } else {
        const hasSound = rms > Math.max(MIN_CONTINUED_SPEECH_RMS, run.noiseFloor * 2);
        run.loudChunks = hasSound ? run.loudChunks + 1 : 0;
        run.quietChunks = run.loudChunks >= 2 ? 0 : run.quietChunks + 1;
        // Give a possible return to speech one more chunk before ending the turn.
        if (run.quietChunks >= SILENCE_CHUNKS && run.loudChunks !== 1) void finishAnswer(run);
      }
      if (run.chunks.length >= MAX_CHUNKS) {
        if (run.heardSpeech) void finishAnswer(run);
        else run.chunks.shift();
      }
    };
  }

  async function finishAnswer(run: VoiceRun) {
    if (current.current !== run || !run.capture?.port.onmessage || run.chunks.length < 3) return;
    run.capture.port.onmessage = null;
    run.microphone!.getAudioTracks().forEach((track) => { track.enabled = false; });
    const end = Math.max(3, run.chunks.length - Math.max(0, run.quietChunks - 2));
    const wav = encodeWav(run.chunks.slice(0, end));
    run.chunks = [];
    await playReply(run, "audio", wav);
  }

  async function playReply(run: VoiceRun, endpoint: "opening" | "audio", wav?: ArrayBuffer) {
    setPhase("thinking");
    try {
      const reply = await requestReply(`${run.sessionUrl}/${endpoint}`, run.controller.signal, wav);
      const buffer = await run.playbackContext!.decodeAudioData(reply.audio);
      if (current.current !== run) return;
      if (!reply.complete) run.lastQuestion = buffer;
      playQuestion(run, buffer, reply.complete);
    } catch (error) {
      if (current.current !== run) return;
      stop();
      setMessage(error instanceof Error ? error.message : "Voice interview interrupted.");
    }
  }

  function playQuestion(run: VoiceRun, buffer: AudioBuffer, complete = false) {
    run.capture!.port.onmessage = null;
    run.microphone?.getAudioTracks().forEach((track) => { track.enabled = false; });
    const playback = run.playbackContext!;
    const player = playback.createBufferSource();
    player.buffer = buffer;
    player.connect(playback.destination);
    player.onended = () => {
      player.disconnect();
      if (current.current !== run) return;
      if (complete) {
        stop();
        setMessage("Voice interview complete.");
      } else {
        listen(run);
      }
    };
    setPhase("speaking");
    player.start();
  }

  async function start() {
    if (!allowed || !localBrowser || resumeLoading || current.current) return;
    const controller = new AbortController();
    const run: VoiceRun = { controller, chunks: [], heardSpeech: false, loudChunks: 0, quietChunks: 0, noiseFloor: 0.003 };
    current.current = run;
    setMessage("");
    setPhase("connecting");
    try {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      run.context = context;
      const playbackContext = new AudioContext();
      run.playbackContext = playbackContext;
      await Promise.all([context.resume(), playbackContext.resume()]);
      const evidence = resume?.analysis?.explicitData;
      const projects = evidence?.projects ?? [];
      const topics = [...new Set([
        ...(evidence?.skills.map(({ label }) => label) ?? []),
        ...(evidence?.technologies.map(({ label }) => label) ?? []),
        ...(evidence?.programmingLanguages.map(({ label }) => label) ?? []),
        ...projects.flatMap((project) => [...project.technologies, ...project.technicalConceptsExplicit]),
        ...(evidence?.certifications.map(({ label }) => label) ?? []),
      ])];
      const response = await fetch(`${SERVICE}/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projects: projects.slice(0, 11).map(({ name, technologies }) =>
            (technologies.length ? `${name} (${technologies.slice(0, 3).join(", ")})` : name).slice(0, 120)
          ),
          topics: topics.slice(0, 36).map((label) => label.slice(0, 120))
        }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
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
      stream.getAudioTracks().forEach((track) => { track.enabled = false; });
      run.microphone = stream;
      await context.audioWorklet.addModule(`${import.meta.env.BASE_URL}local-voice-capture.js`);
      if (current.current !== run) return;
      run.capture = new AudioWorkletNode(context, "local-voice-capture");
      context.createMediaStreamSource(stream).connect(run.capture);
      run.capture.connect(context.destination);
      await playReply(run, "opening");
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
              <p className="text-sm text-slate-600">The interviewer asks the first question aloud. Answer when listening begins.</p>
              <p className="text-sm text-slate-600">{resumeLoading ? "Loading interview topics…" : resume?.analysis
                ? `Interview topics from ${resume.originalFilename}`
                : "General practice. Analyze a resume in My resume for project and skill questions."}</p>
              <button type="button" className="primary-button" disabled={resumeLoading} onClick={() => void start()}>Start local voice interview</button>
            </>
          ) : (
            <div className="flex flex-wrap gap-3">
              {phase === "listening" && <button type="button" className="rounded-lg border border-slate-300 px-4 py-2" onClick={() => {
                const run = current.current;
                if (run?.lastQuestion) playQuestion(run, run.lastQuestion);
              }}>Replay question</button>}
              {phase === "listening" && <button type="button" className="primary-button" disabled={!canFinish} onClick={() => {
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
