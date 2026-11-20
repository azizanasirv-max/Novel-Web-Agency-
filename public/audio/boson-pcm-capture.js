class BosonPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const targetRate = options.processorOptions?.targetRate || 24000;
    const chunkMs = options.processorOptions?.chunkMs || 50;
    this.targetRate = targetRate;
    this.chunkSize = Math.round(targetRate * chunkMs / 1000);
    this.chunk = new Float32Array(this.chunkSize);
    this.offset = 0;
    this.phase = 0;

    // A second-order Butterworth low-pass prevents >12 kHz content from
    // aliasing into the 24 kHz PCM stream during downsampling.
    const cutoff = Math.min(targetRate * 0.45, sampleRate * 0.45);
    const w0 = 2 * Math.PI * cutoff / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cos) / 2) / a0;
    this.b1 = (1 - cos) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }

  process(inputs, outputs) {
    const channels = inputs[0];
    const output = outputs[0];
    if (output?.[0]) output[0].fill(0);
    if (!channels?.length || !channels[0]?.length) return true;

    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (let c = 0; c < channels.length; c++) sample += channels[c][i] || 0;
      sample /= channels.length;

      const filtered = this.b0 * sample + this.b1 * this.x1 + this.b2 * this.x2
        - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = sample;
      this.y2 = this.y1;
      this.y1 = filtered;

      this.phase += this.targetRate;
      if (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.chunk[this.offset++] = Math.max(-1, Math.min(1, filtered));
        if (this.offset === this.chunkSize) {
          const block = this.chunk;
          this.chunk = new Float32Array(this.chunkSize);
          this.offset = 0;
          this.port.postMessage({ samples: block }, [block.buffer]);
        }
      }
    }
    return true;
  }
}

registerProcessor('boson-pcm-capture', BosonPcmCaptureProcessor);
