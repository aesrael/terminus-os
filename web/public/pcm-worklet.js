/* Microphone audio as the host's dictation wants it (server listen.ts): 16 kHz mono 16-bit. */
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.at = 0; this.last = 0; this.out = []; }
  process(inputs) {
    const mono = inputs[0] && inputs[0][0];
    if (!mono) return true;
    // Linear resample; `at` is the next output position, in input samples, carried across blocks.
    while (this.at < mono.length - 1) {
      const i = Math.floor(this.at), f = this.at - i;
      const a = i < 0 ? this.last : mono[i];
      const v = Math.max(-1, Math.min(1, a + (mono[i + 1] - a) * f));
      this.out.push(v < 0 ? v * 32768 : v * 32767);
      this.at += this.step;
    }
    this.at -= mono.length;
    this.last = mono[mono.length - 1];
    if (this.out.length >= 1600) { const pcm = Int16Array.from(this.out); this.out = []; this.port.postMessage(pcm.buffer, [pcm.buffer]); }
    return true;
  }
}
registerProcessor("pcm", Pcm);
