interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognitionConstructor = new () => BrowserRecognition;
type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionConstructor;
  webkitSpeechRecognition?: RecognitionConstructor;
};

const SPEECH_LANGUAGE = "en-US";
const SILENCE_MS = 2_000;
const MAX_CAPTURE_MS = 90_000;
const FINAL_RESULT_GRACE_MS = 3_000;

function recognitionConstructor() {
  const speechWindow = window as SpeechWindow;
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
}

export function supportsVoiceInterview() {
  return window.isSecureContext && Boolean(recognitionConstructor()) &&
    typeof window.SpeechSynthesisUtterance === "function" && Boolean(window.speechSynthesis);
}

export function speakInterviewQuestion(prompt: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const synthesis = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(prompt);
    utterance.lang = SPEECH_LANGUAGE;
    utterance.rate = 0.95;
    const voices = synthesis.getVoices();
    const localVoice = voices.find((voice) => voice.localService && voice.lang === SPEECH_LANGUAGE) ??
      voices.find((voice) => voice.localService && voice.lang.startsWith("en"));
    if (localVoice) utterance.voice = localVoice;

    const finish = (error?: unknown) => {
      window.clearTimeout(timer);
      utterance.onend = null;
      utterance.onerror = null;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      finish(signal.reason ?? new DOMException("Playback stopped", "AbortError"));
      synthesis.cancel();
    };
    const timer = window.setTimeout(() => {
      finish(new Error("Question playback took too long. You can read the question and start listening."));
      synthesis.cancel();
    }, 60_000);
    utterance.onend = () => finish();
    utterance.onerror = () => finish(new Error("Question playback failed. You can read the question and start listening."));
    signal.addEventListener("abort", abort, { once: true });
    try {
      synthesis.speak(utterance);
    } catch (error) {
      finish(error);
    }
  });
}

export function listenForInterviewAnswer(
  signal: AbortSignal,
  onTranscript: (transcript: string, finalText: string) => void
) {
  const Recognition = recognitionConstructor();
  if (!Recognition) throw new Error("Speech recognition is unavailable in this browser.");
  const recognition = new Recognition();
  recognition.lang = SPEECH_LANGUAGE;
  recognition.continuous = true;
  recognition.interimResults = true;

  let finishSpeaking = () => {};
  const result = new Promise<string>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    let transcript = "";
    let finalText = "";
    let speaking = false;
    let stopping = false;
    let silenceTimer: number | undefined;
    let finalResultTimer: number | undefined;

    const finish = (error?: Error) => {
      stopping = true;
      window.clearTimeout(silenceTimer);
      window.clearTimeout(finalResultTimer);
      window.clearTimeout(captureTimer);
      signal.removeEventListener("abort", abort);
      recognition.onspeechstart = null;
      recognition.onspeechend = null;
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      if (error) reject(error);
      else resolve(finalText);
    };
    const abort = () => {
      finish(new DOMException("Listening stopped", "AbortError"));
      recognition.abort();
    };
    finishSpeaking = () => {
      if (stopping) return;
      stopping = true;
      window.clearTimeout(silenceTimer);
      finalResultTimer = window.setTimeout(() => {
        finish();
        recognition.abort();
      }, FINAL_RESULT_GRACE_MS);
      try {
        recognition.stop();
      } catch {
        finish();
        recognition.abort();
      }
    };
    const captureTimer = window.setTimeout(finishSpeaking, MAX_CAPTURE_MS);
    const waitForSilence = () => {
      window.clearTimeout(silenceTimer);
      if (!speaking && transcript && !stopping) {
        silenceTimer = window.setTimeout(finishSpeaking, SILENCE_MS);
      }
    };

    recognition.onspeechstart = () => {
      speaking = true;
      window.clearTimeout(silenceTimer);
    };
    recognition.onspeechend = () => {
      speaking = false;
      waitForSilence();
    };
    recognition.onresult = ({ results }) => {
      const segments = Array.from(results);
      finalText = segments.filter((segment) => segment.isFinal)
        .map((segment) => segment[0].transcript.trim()).join(" ").trim().slice(0, 20_000);
      transcript = segments.map((segment) => segment[0].transcript.trim())
        .join(" ").trim().slice(0, 20_000);
      onTranscript(transcript, finalText);
      if (finalText.length === 20_000) finishSpeaking();
      else waitForSilence();
    };
    recognition.onend = () => finish();
    recognition.onerror = ({ error }) => {
      if (error === "no-speech") return finish();
      if (error === "not-allowed" || error === "service-not-allowed") {
        return finish(new Error("Allow microphone access in your browser, then try listening again."));
      }
      if (error === "audio-capture") return finish(new Error("A working microphone is required to listen."));
      finish(new Error("The browser’s speech recognition service was interrupted."));
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      recognition.start();
    } catch {
      finish(new Error("The browser couldn’t start listening. Select Listen again to retry."));
    }
  });
  return { result, finish: () => finishSpeaking() };
}
