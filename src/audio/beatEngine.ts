/**
 * High-resolution 64-band real-time local DSP audio analyzer (zero external APIs, zero AI).
 * Engineered for full-frequency expressive fabric reaction:
 * - 64 perceptually spaced logarithmic frequency bands (28 Hz -> 14 kHz)
 * - Automatic gain control (AGC) so both quiet intros and wall-of-sound drops stay vivid
 * - Minimal 3-tap spatial smoothing so individual frequencies stay crisp & distinct
 * - 4 dedicated musical stems: sub, kick, mid, high
 */

export const SPECTRUM_BANDS = 64;

export interface AudioWaveMetrics {
  /** Deep subwoofer energy (28–90 Hz) */
  sub: number;
  /** Punchy kick-drum transient envelope (90–190 Hz) */
  kick: number;
  /** Melody / snare / vocal energy (240–2600 Hz) */
  mid: number;
  /** Crisp hi-hat / air sparkle energy (3–14 kHz) */
  high: number;
  /** Overall normalized musical energy (0..1) */
  energy: number;
  /** 64 crisp, AGC-balanced, live logarithmic frequency bands (0..1) */
  spectrum: Float32Array;
  /** True when a distinct kick transient punches through (triggers traveling silk wave) */
  kickFired: boolean;
}

export class LocalBeatEngine {
  private rawBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));
  private rawBands = new Float32Array(SPECTRUM_BANDS);
  private smoothBands = new Float32Array(SPECTRUM_BANDS);
  private crispBands = new Float32Array(SPECTRUM_BANDS);

  private peakRef = 0.42;
  private kickHistory = new Float32Array(42);
  private kickHistIdx = 0;
  private kickHistCount = 0;

  private prevKickEnergy = 0;
  private lastKickMs = 0;
  private lastTimeMs = 0;

  private subSmooth = 0;
  private kickEnv = 0;
  private midSmooth = 0;
  private highSmooth = 0;
  private energySmooth = 0;

  reset() {
    this.rawBands.fill(0);
    this.smoothBands.fill(0);
    this.crispBands.fill(0);
    this.kickHistory.fill(0);
    this.kickHistIdx = 0;
    this.kickHistCount = 0;
    this.peakRef = 0.42;
    this.prevKickEnergy = 0;
    this.lastKickMs = 0;
    this.lastTimeMs = 0;
    this.subSmooth = 0;
    this.kickEnv = 0;
    this.midSmooth = 0;
    this.highSmooth = 0;
    this.energySmooth = 0;
  }

  update(analyser: AnalyserNode | null, isPlaying: boolean, nowMs: number): AudioWaveMetrics {
    const dt =
      this.lastTimeMs > 0
        ? Math.min(0.06, Math.max(0.004, (nowMs - this.lastTimeMs) / 1000))
        : 1 / 60;
    this.lastTimeMs = nowMs;

    if (!analyser || !isPlaying) {
      const decay = Math.exp(-5.0 * dt);
      this.subSmooth *= decay;
      this.kickEnv *= Math.exp(-6.0 * dt);
      this.midSmooth *= decay;
      this.highSmooth *= decay;
      this.energySmooth *= decay;
      for (let i = 0; i < SPECTRUM_BANDS; i++) {
        this.smoothBands[i] *= decay;
        this.crispBands[i] *= decay;
      }
      return {
        sub: this.subSmooth,
        kick: this.kickEnv,
        mid: this.midSmooth,
        high: this.highSmooth,
        energy: this.energySmooth,
        spectrum: this.crispBands,
        kickFired: false,
      };
    }

    const binCount = analyser.frequencyBinCount;
    if (this.rawBins.length !== binCount) {
      this.rawBins = new Uint8Array(new ArrayBuffer(binCount));
    }
    analyser.getByteFrequencyData(this.rawBins);

    const sampleRate = analyser.context.sampleRate || 48000;
    const nyquist = sampleRate * 0.5;
    const minFreq = 28;
    const maxFreq = Math.min(nyquist * 0.92, 14000);
    const logRatio = Math.log(maxFreq / minFreq);

    let frameMax = 0;
    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const f0 = minFreq * Math.exp((b / SPECTRUM_BANDS) * logRatio);
      const f1 = minFreq * Math.exp(((b + 1) / SPECTRUM_BANDS) * logRatio);
      const i0 = Math.max(1, Math.min(binCount - 1, Math.floor((f0 / nyquist) * binCount)));
      const i1 = Math.max(i0, Math.min(binCount - 1, Math.ceil((f1 / nyquist) * binCount)));

      let peak = 0;
      let sum = 0;
      let count = 0;
      for (let i = i0; i <= i1; i++) {
        const v = this.rawBins[i] / 255;
        if (v > peak) peak = v;
        sum += v;
        count++;
      }
      const avg = count > 0 ? sum / count : 0;
      let val = avg * 0.38 + peak * 0.62;
      const normB = b / (SPECTRUM_BANDS - 1);
      const tilt = 0.88 + Math.pow(normB, 0.85) * 1.15;
      val *= tilt;
      this.rawBands[b] = val;
      if (val > frameMax) frameMax = val;
    }

    if (frameMax > this.peakRef) {
      this.peakRef += (frameMax - this.peakRef) * (1 - Math.exp(-3.5 * dt));
    } else {
      this.peakRef += (Math.max(0.32, frameMax * 0.92) - this.peakRef) * (1 - Math.exp(-0.28 * dt));
    }
    const agcScale = 1 / Math.max(0.32, Math.min(1.45, this.peakRef));

    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const norm = Math.max(0, Math.min(1.15, (this.rawBands[b] * agcScale - 0.08) / 0.92));
      const shaped = Math.pow(Math.min(1, norm), 1.32);

      const cur = this.smoothBands[b];
      if (shaped > cur) {
        const attackK = 1 - Math.exp(-26 * dt);
        this.smoothBands[b] = cur + (shaped - cur) * attackK;
      } else {
        const releaseSpeed = 6.2 + (b / SPECTRUM_BANDS) * 5.8;
        const releaseK = 1 - Math.exp(-releaseSpeed * dt);
        this.smoothBands[b] = cur + (shaped - cur) * releaseK;
      }
    }

    for (let b = 0; b < SPECTRUM_BANDS; b++) {
      const bm = this.smoothBands[Math.max(0, b - 1)];
      const b0 = this.smoothBands[b];
      const bp = this.smoothBands[Math.min(SPECTRUM_BANDS - 1, b + 1)];
      this.crispBands[b] = bm * 0.16 + b0 * 0.68 + bp * 0.16;
    }

    const bandAvg = (start: number, end: number) => {
      let s = 0;
      for (let i = start; i < end; i++) s += this.smoothBands[i];
      return s / Math.max(1, end - start);
    };

    const rawSub = bandAvg(0, 11);
    const rawKick = bandAvg(9, 20);
    const rawMid = bandAvg(22, 44);
    const rawHigh = bandAvg(44, 64);
    const rawTotal = Math.min(1, rawSub * 0.36 + rawKick * 0.28 + rawMid * 0.22 + rawHigh * 0.14);

    const kickFlux = Math.max(0, rawKick - this.prevKickEnergy);
    this.prevKickEnergy = this.prevKickEnergy * 0.68 + rawKick * 0.32;

    this.kickHistory[this.kickHistIdx] = rawKick;
    this.kickHistIdx = (this.kickHistIdx + 1) % this.kickHistory.length;
    if (this.kickHistCount < this.kickHistory.length) this.kickHistCount++;

    let kickMean = 0;
    for (let i = 0; i < this.kickHistCount; i++) kickMean += this.kickHistory[i];
    kickMean /= Math.max(1, this.kickHistCount);

    let kickFired = false;
    const sinceKick = nowMs - this.lastKickMs;
    if (
      this.kickHistCount >= 6 &&
      sinceKick >= 230 &&
      rawKick > Math.max(0.26, kickMean * 1.06) &&
      kickFlux > 0.045
    ) {
      kickFired = true;
      this.lastKickMs = nowMs;
      this.kickEnv = Math.max(this.kickEnv, Math.min(1, 0.45 + rawKick * 0.52 + kickFlux * 1.8));
    } else {
      this.kickEnv *= Math.exp(-5.4 * dt);
    }

    const subK = rawSub > this.subSmooth ? 18 : 6.2;
    const midK = rawMid > this.midSmooth ? 20 : 8.0;
    const highK = rawHigh > this.highSmooth ? 26 : 11.0;

    this.subSmooth += (rawSub - this.subSmooth) * (1 - Math.exp(-subK * dt));
    this.midSmooth += (rawMid - this.midSmooth) * (1 - Math.exp(-midK * dt));
    this.highSmooth += (rawHigh - this.highSmooth) * (1 - Math.exp(-highK * dt));
    this.energySmooth += (rawTotal - this.energySmooth) * (1 - Math.exp(-10 * dt));

    return {
      sub: this.subSmooth,
      kick: this.kickEnv,
      mid: this.midSmooth,
      high: this.highSmooth,
      energy: this.energySmooth,
      spectrum: this.crispBands,
      kickFired,
    };
  }
}
