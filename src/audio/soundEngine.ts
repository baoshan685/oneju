import type { VoiceTone } from '../../shared/types';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private unlocked = false;
  private lastTickAt = 0;

  setEnabled(value: boolean) {
    this.enabled = value;
  }

  private getReadyContext(): AudioContext | null {
    if (!this.enabled || !this.unlocked || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return null;
    }
    return this.ctx;
  }

  unlock() {
    this.unlocked = true;
    if (!this.enabled || typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  playCharTick(tone: VoiceTone) {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastTickAt < 0.028) return;
    this.lastTickAt = now;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    let freq = 620;
    let endFreq = 380;
    let type: OscillatorType = 'triangle';
    let peak = 0.018;
    let dur = 0.024;

    switch (tone) {
      case 'metallic':
        freq = 920 + Math.random() * 140;
        endFreq = 520;
        type = 'square';
        peak = 0.011;
        dur = 0.018;
        break;
      case 'nervous':
        freq = 540 + Math.random() * 160;
        endFreq = 410;
        type = 'sine';
        peak = 0.018;
        dur = 0.022;
        break;
      case 'smoky':
        freq = 320 + Math.random() * 60;
        endFreq = 190;
        type = 'triangle';
        peak = 0.02;
        dur = 0.028;
        break;
      case 'crisp':
        freq = 1280 + Math.random() * 120;
        endFreq = 860;
        type = 'sine';
        peak = 0.013;
        dur = 0.014;
        break;
      case 'hollow':
        freq = 440 + Math.random() * 40;
        endFreq = 260;
        type = 'sine';
        peak = 0.022;
        dur = 0.036;
        break;
      case 'clinical':
        freq = 1040 + Math.random() * 200;
        endFreq = 640;
        type = 'triangle';
        peak = 0.012;
        dur = 0.016;
        break;
      case 'void':
        freq = 210 + Math.random() * 25;
        endFreq = 165;
        type = 'sine';
        peak = 0.02;
        dur = 0.045;
        break;
    }

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + dur + 0.005);
  }

  playBoltLoosen(stage: 1 | 2) {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Metallic latch click + low slide
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(stage === 2 ? 260 : 185, now);
    osc.frequency.exponentialRampToValueAtTime(stage === 2 ? 120 : 95, now + 0.16);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(stage === 2 ? 900 : 620, now);
    filter.Q.setValueAtTime(3.2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  playSuspicionSpike() {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.24);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  playShutterSlam() {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Short filtered noise burst for iron shutter slam
    const bufferSize = Math.floor(ctx.sampleRate * 0.22);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.045));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(480, now);
    filter.Q.setValueAtTime(1.4, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.14, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);

    // Low iron thud
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.24);
    oGain.gain.setValueAtTime(0.12, now);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    osc.connect(oGain);
    oGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  playDoorUnlock() {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Deadbolt clack
    const bolt = ctx.createOscillator();
    const boltGain = ctx.createGain();
    bolt.type = 'triangle';
    bolt.frequency.setValueAtTime(320, now);
    bolt.frequency.exponentialRampToValueAtTime(110, now + 0.11);
    boltGain.gain.setValueAtTime(0.06, now);
    boltGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    bolt.connect(boltGain);
    boltGain.connect(ctx.destination);
    bolt.start(now);
    bolt.stop(now + 0.15);

    // 2. Warm minimal resonant chord opening into light (D3, A3, F#4)
    const freqs = [146.83, 220.0, 369.99];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + 0.08 + idx * 0.05);
      g.gain.setValueAtTime(0.0001, now + 0.08 + idx * 0.05);
      g.gain.linearRampToValueAtTime(0.032 - idx * 0.006, now + 0.45 + idx * 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + 0.08 + idx * 0.05);
      osc.stop(now + 2.5);
    });
  }
}

export const soundEngine = new SoundEngine();
