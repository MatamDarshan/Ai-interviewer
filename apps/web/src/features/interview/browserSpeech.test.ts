import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listenForInterviewAnswer, speakInterviewQuestion, supportsVoiceInterview } from "./browserSpeech";

class Recognition {
  static current: Recognition;
  lang = "";
  continuous = false;
  interimResults = false;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onresult: ((event: { results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();

  constructor() {
    Recognition.current = this;
  }

  dispatch(...segments: Array<[text: string, final: boolean]>) {
    this.onresult?.({ results: segments.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })) });
  }
}

class Utterance {
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly text: string) {}
}

const audioOutput = { getVoices: () => [], speak: vi.fn<(utterance: Utterance) => void>(), cancel: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("window", {
    isSecureContext: true,
    webkitSpeechRecognition: Recognition,
    SpeechSynthesisUtterance: Utterance,
    speechSynthesis: audioOutput,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("voice interview browser adapter", () => {
  it("plays the whole question before a caller can start recognition", async () => {
    expect(supportsVoiceInterview()).toBe(true);
    const controller = new AbortController();
    let finished = false;
    const playback = speakInterviewQuestion("Explain idempotency.", controller.signal).then(() => { finished = true; });
    const utterance = audioOutput.speak.mock.calls[0]?.[0];
    expect(utterance?.text).toBe("Explain idempotency.");
    expect(finished).toBe(false);
    utterance?.onend?.();
    await playback;
    expect(finished).toBe(true);
  });

  it("streams interim results, waits through a short pause, and submits final words only", async () => {
    const onTranscript = vi.fn();
    const listener = listenForInterviewAnswer(new AbortController().signal, onTranscript);
    const input = Recognition.current;
    expect(input.start).toHaveBeenCalledOnce();
    expect(input.continuous && input.interimResults).toBe(true);
    input.onspeechstart?.();
    input.dispatch(["I would", true], ["use a", false]);
    expect(onTranscript).toHaveBeenLastCalledWith("I would use a", "I would");
    input.onspeechend?.();
    vi.advanceTimersByTime(1500);
    input.onspeechstart?.();
    vi.advanceTimersByTime(1000);
    expect(input.stop).not.toHaveBeenCalled();
    input.dispatch(["I would", true], ["use a transaction.", true]);
    input.onspeechend?.();
    vi.advanceTimersByTime(2000);
    expect(input.stop).toHaveBeenCalledOnce();
    input.dispatch(["I would", true], ["use a transaction.", true], ["unconfirmed", false]);
    input.onend?.();
    await expect(listener.result).resolves.toBe("I would use a transaction.");
  });

  it("gives final results time to arrive after Finish speaking", async () => {
    const listener = listenForInterviewAnswer(new AbortController().signal, vi.fn());
    const input = Recognition.current;
    listener.finish();
    listener.finish();
    expect(input.stop).toHaveBeenCalledOnce();
    input.dispatch(["the final answer", true]);
    input.onend?.();
    await expect(listener.result).resolves.toBe("the final answer");
  });

  it("discards callbacks and releases the microphone when cancelled", async () => {
    const controller = new AbortController();
    const onTranscript = vi.fn();
    const listener = listenForInterviewAnswer(controller.signal, onTranscript);
    const outcome = expect(listener.result).rejects.toMatchObject({ name: "AbortError" });
    const input = Recognition.current;
    controller.abort();
    input.dispatch(["late event", true]);
    expect(input.abort).toHaveBeenCalledOnce();
    expect(onTranscript).not.toHaveBeenCalled();
    await outcome;
  });

  it("handles microphone denial and time-limits capture without sending interim text", async () => {
    const denied = listenForInterviewAnswer(new AbortController().signal, vi.fn());
    const denial = expect(denied.result).rejects.toThrow("Allow microphone access");
    Recognition.current.onerror?.({ error: "not-allowed" });
    await denial;

    const listener = listenForInterviewAnswer(new AbortController().signal, vi.fn());
    const input = Recognition.current;
    input.onspeechstart?.();
    input.dispatch(["unfinished", false]);
    vi.advanceTimersByTime(93_000);
    expect(input.stop).toHaveBeenCalledOnce();
    expect(input.abort).toHaveBeenCalledOnce();
    await expect(listener.result).resolves.toBe("");
  });
});
