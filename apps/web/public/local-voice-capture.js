class LocalVoiceCapture extends AudioWorkletProcessor {
  chunk = new Float32Array(1600);
  used = 0;

  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (const sample of mono) {
      this.chunk[this.used++] = sample;
      if (this.used === this.chunk.length) {
        this.port.postMessage(this.chunk, [this.chunk.buffer]);
        this.chunk = new Float32Array(1600);
        this.used = 0;
      }
    }
    return true;
  }
}

registerProcessor("local-voice-capture", LocalVoiceCapture);
