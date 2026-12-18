export const SAMPLE_RATE = 16_000;

export function encodeWav(chunks: Float32Array[]) {
  const bytes = chunks.reduce((total, chunk) => total + chunk.length * 2, 0);
  const buffer = new ArrayBuffer(bytes + 44);
  const wav = new DataView(buffer);
  const tag = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) wav.setUint8(offset + index, value.charCodeAt(index));
  };
  tag(0, "RIFF");
  wav.setUint32(4, bytes + 36, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, SAMPLE_RATE, true);
  wav.setUint32(28, SAMPLE_RATE * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  tag(36, "data");
  wav.setUint32(40, bytes, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      wav.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 32767, true);
      offset += 2;
    }
  }
  return buffer;
}
