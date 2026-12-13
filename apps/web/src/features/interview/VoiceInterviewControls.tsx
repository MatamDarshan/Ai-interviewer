import { useCallback, useEffect, useRef, useState } from "react";
import { listenForInterviewAnswer, speakInterviewQuestion, supportsVoiceInterview } from "./browserSpeech";

type Phase = "idle" | "speaking" | "checking" | "listening" | "ready";

interface VoiceInterviewControlsProps {
  turnId: string;
  prompt: string;
  busy: boolean;
  requiresCode: boolean;
  checkVoiceAccess: () => Promise<boolean>;
  onManageConsent: () => void;
  onTranscript: (turnId: string, text: string, autoSubmit: boolean) => void;
}

const buttonStyle = "rounded-md border border-slate-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50";

export function VoiceInterviewControls(props: VoiceInterviewControlsProps) {
  const { turnId, prompt, requiresCode, busy, checkVoiceAccess, onManageConsent } = props;
  const [available] = useState(supportsVoiceInterview);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");
  const [transcript, setTranscript] = useState("");
  const lastTurn = useRef<string | null>(null);
  const current = useRef<{ controller: AbortController; finish?: () => void } | null>(null);
  const callbacks = useRef(props);

  useEffect(() => { callbacks.current = props; }, [props]);

  const cancelCapture = useCallback(() => {
    const capture = current.current;
    current.current = null;
    capture?.controller.abort();
  }, []);

  const stopVoice = useCallback(() => {
    cancelCapture();
    setEnabled(false);
    setPhase("idle");
    setTranscript("");
    setMessage("");
  }, [cancelCapture]);

  useEffect(() => cancelCapture, [cancelCapture]);

  useEffect(() => {
    if (!available) return;
    let ignore = false;
    const refreshAccess = () => {
      void checkVoiceAccess().then((value) => {
        if (!ignore) {
          setAllowed(value);
          if (!value) stopVoice();
        }
      }).catch(() => {
        if (!ignore) {
          stopVoice();
          setAllowed(null);
          setMessage("Voice consent could not be checked. You can continue in text mode.");
        }
      });
    };
    const stopOnHide = () => {
      if (document.hidden) stopVoice();
      else refreshAccess();
    };
    refreshAccess();
    document.addEventListener("visibilitychange", stopOnHide);
    window.addEventListener("pagehide", stopVoice);
    return () => {
      ignore = true;
      document.removeEventListener("visibilitychange", stopOnHide);
      window.removeEventListener("pagehide", stopVoice);
    };
  }, [available, checkVoiceAccess, stopVoice]);

  const runTurn = useCallback(async (turn: { id: string; prompt: string; requiresCode: boolean }, readPrompt: boolean) => {
    cancelCapture();
    lastTurn.current = turn.id;
    const capture: NonNullable<typeof current.current> = { controller: new AbortController() };
    current.current = capture;
    const { signal } = capture.controller;
    let recoverableText = "";
    setTranscript("");
    setMessage("");
    try {
      if (readPrompt) {
        setPhase("speaking");
        await speakInterviewQuestion(turn.prompt, signal);
      }
      if (signal.aborted) return;
      setPhase("checking");
      const hasConsent = await callbacks.current.checkVoiceAccess();
      if (signal.aborted) return;
      setAllowed(hasConsent);
      if (!hasConsent) {
        stopVoice();
        return;
      }
      setPhase("listening");
      const listener = listenForInterviewAnswer(signal, (draft, finalText) => {
        recoverableText = finalText;
        setTranscript(draft);
      });
      capture.finish = listener.finish;
      const text = await listener.result;
      if (signal.aborted || callbacks.current.turnId !== turn.id) return;
      setTranscript(text);
      setPhase("ready");
      if (!text) {
        setMessage("No speech was transcribed. Try listening again or type your answer.");
        return;
      }
      if (turn.requiresCode) setMessage("Transcript ready. Add your program and submit both together.");
      callbacks.current.onTranscript(turn.id, text, !turn.requiresCode);
    } catch (error) {
      if (signal.aborted) return;
      setPhase("ready");
      setMessage(error instanceof Error ? error.message : "Voice mode was interrupted.");
      setTranscript(recoverableText);
      if (recoverableText && callbacks.current.turnId === turn.id) {
        callbacks.current.onTranscript(turn.id, recoverableText, false);
      }
    } finally {
      if (current.current === capture) current.current = null;
    }
  }, [cancelCapture, stopVoice]);

  useEffect(() => {
    if (busy) {
      if (current.current) {
        cancelCapture();
        setPhase("ready");
      }
      return;
    }
    if (enabled && allowed && !document.hidden && lastTurn.current !== turnId) {
      void runTurn({ id: turnId, prompt, requiresCode }, true);
    }
  }, [allowed, busy, cancelCapture, enabled, prompt, requiresCode, runTurn, turnId]);

  const startVoice = (readPrompt: boolean) => {
    if (!allowed || busy || document.hidden) return;
    setEnabled(true);
    void runTurn({ id: turnId, prompt, requiresCode }, readPrompt);
  };

  const active = phase === "speaking" || phase === "checking" || phase === "listening";

  return (
    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/70 p-3 text-xs text-slate-300">
      <h3 className="font-semibold text-white">Voice interview</h3>
      {!available ? (
        <p>Voice mode needs a secure page and browser support for speech recognition and playback.</p>
      ) : allowed === false ? (
        <div className="flex flex-wrap items-center gap-2">
          <p>Grant microphone streaming and transcript retention consent to start voice mode.</p>
          <button type="button" className={buttonStyle} onClick={onManageConsent}>Manage consent</button>
        </div>
      ) : (
        <>
          {!enabled && <p>Your browser may send audio to its speech provider. The interview stores the resulting answer text.</p>}
          <div className="flex flex-wrap items-center gap-2">
            {!enabled ? (
              <button type="button" disabled={busy || !allowed} className={buttonStyle} onClick={() => startVoice(true)}>
                Start voice mode
              </button>
            ) : (
              <>
                {phase === "listening" && (
                  <button type="button" className={buttonStyle} onClick={() => current.current?.finish?.()}>Finish speaking</button>
                )}
                {!active && (
                  <>
                    <button type="button" disabled={busy} className={buttonStyle} onClick={() => startVoice(false)}>Listen again</button>
                    <button type="button" disabled={busy} className={buttonStyle} onClick={() => startVoice(true)}>Repeat question</button>
                  </>
                )}
                <button type="button" className={buttonStyle} onClick={stopVoice}>Stop voice mode</button>
              </>
            )}
          </div>
          <p role="status">
            {busy && enabled ? "Processing answer…" :
              phase === "speaking" ? "Reading the question…" :
              phase === "checking" || allowed === null ? (message || "Checking microphone consent…") :
              phase === "listening" ? "Listening. Pause to submit your answer, or select Finish speaking." : message}
          </p>
          {enabled && transcript && (
            <p className="max-h-32 overflow-auto whitespace-pre-wrap text-sky-200" aria-label="Live transcript">{transcript}</p>
          )}
        </>
      )}
    </div>
  );
}
