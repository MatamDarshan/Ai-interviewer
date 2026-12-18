import { expect, it } from "vitest";
import { encodeWav } from "./localVoiceWav";

it("sends the captured chunks as mono 16 kHz PCM without changing their order", () => {
  const audio = encodeWav([Float32Array.of(-1, 0), Float32Array.of(0.5, 2)]);
  const wav = new DataView(audio);
  expect(new TextDecoder().decode(audio.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(audio.slice(8, 12))).toBe("WAVE");
  expect(wav.getUint16(22, true)).toBe(1);
  expect(wav.getUint32(24, true)).toBe(16_000);
  expect(wav.getUint32(40, true)).toBe(8);
  expect([44, 46, 48, 50].map((offset) => wav.getInt16(offset, true))).toEqual([-32767, 0, 16383, 32767]);
});
