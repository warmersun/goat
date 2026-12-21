import type { AudioCue, SoundSystem } from '../types';

type AudioContextCtor = typeof AudioContext;

export class SoundSystemImpl implements SoundSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private breezeBuffer: AudioBuffer | null = null;

  // Ambient nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private gustLfo: OscillatorNode | null = null;
  private gustLfoGain: GainNode | null = null;
  private tensionOsc: OscillatorNode | null = null;
  private tensionLfo: OscillatorNode | null = null;
  private tensionLfoGain: GainNode | null = null;
  private tensionGain: GainNode | null = null;

  private muted = false;
  private altitudeRatio = 0;
  private dangerRatio = 0;
  private lastAppliedAlt = -1;
  private lastAppliedDanger = -1;
  private ambientReady = false;
  private disposed = false;

  public unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Blocked by browser policy until user gesture
      });
    }
    this.ensureAmbient();
    this.applyAmbient();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, now, 0.03);
    }
  }

  public setAmbient(altitudeRatio: number, dangerRatio: number): void {
    const alt = Math.max(0, Math.min(1, altitudeRatio));
    const dng = Math.max(0, Math.min(1, dangerRatio));
    if (
      this.ambientReady &&
      Math.abs(alt - this.lastAppliedAlt) <= 0.012 &&
      Math.abs(dng - this.lastAppliedDanger) <= 0.012
    ) {
      return;
    }
    this.altitudeRatio = alt;
    this.dangerRatio = dng;
    this.applyAmbient();
  }

  public play(cue: AudioCue): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running' || !this.masterGain) return;

    const now = ctx.currentTime;
    switch (cue) {
      case 'jump':
        this.playJump(ctx, now);
        break;
      case 'land':
        this.playLand(ctx, now);
        break;
      case 'eat':
        this.playEat(ctx, now);
        break;
      case 'lick':
        this.playLick(ctx, now);
        break;
      case 'drink':
        this.playDrink(ctx, now);
        break;
      case 'bleat':
        this.playBleat(ctx, now, 1);
        break;
      case 'headbutt':
        this.playHeadbutt(ctx, now);
        break;
      case 'kiss':
        this.playKiss(ctx, now);
        break;
      case 'hump':
        this.playHump(ctx, now);
        break;
      case 'kid_born':
        this.playKidBorn(ctx, now);
        break;
      case 'wolf_howl':
        this.playWolfHowl(ctx, now);
        break;
      case 'lion_snarl':
        this.playLionSnarl(ctx, now);
        break;
      case 'bear_roar':
        this.playBearRoar(ctx, now);
        break;
      case 'hurt':
        this.playHurt(ctx, now);
        break;
      case 'gameover':
        this.playGameOver(ctx, now);
        break;
      case 'mineral_rush':
        this.playMineralRush(ctx, now);
        break;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const win = window as unknown as {
      AudioContext?: AudioContextCtor;
      webkitAudioContext?: AudioContextCtor;
    };
    const Ctor = win.AudioContext || win.webkitAudioContext;
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createPinkNoiseBuffer(ctx, 2.5);
      this.breezeBuffer = this.createSmoothBreezeBuffer(ctx, 4.0);
      return ctx;
    } catch {
      return null;
    }
  }

  private crossfadeLoop(data: Float32Array, fadeSamples: number): void {
    const len = data.length;
    const n = Math.min(fadeSamples, Math.floor(len / 4));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const tailIdx = len - n + i;
      const blended = data[tailIdx] * (1 - t) + data[i] * t;
      data[i] = blended;
      data[tailIdx] = blended * (1 - t) + data[tailIdx] * t;
    }
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }
    this.crossfadeLoop(data, 2048);
    return buffer;
  }

  private createSmoothBreezeBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Heavy brown/lowpass smoothing for soft warm alpine air with zero hiss/static
    let last = 0;
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.018 * white) / 1.018;
      smooth = smooth * 0.965 + last * 0.035;
      data[i] = smooth * 1.4;
    }
    this.crossfadeLoop(data, 4096);
    return buffer;
  }

  private ensureAmbient(): void {
    if (this.ambientReady || !this.ctx || !this.masterGain || !this.breezeBuffer) return;
    const ctx = this.ctx;

    // 1. Soft warm alpine breeze bed (brown-smoothed, deep lowpass, organic gust LFO)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.breezeBuffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 140;
    windFilter.Q.value = 0.7;

    const gustLfo = ctx.createOscillator();
    gustLfo.type = 'sine';
    gustLfo.frequency.value = 0.11;
    const gustLfoGain = ctx.createGain();
    gustLfoGain.gain.value = 35;
    gustLfo.connect(gustLfoGain);
    gustLfoGain.connect(windFilter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.008;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.masterGain);
    windSrc.start();
    gustLfo.start();

    // 2. Subtle low danger tension pulse (silent when patrolling / calm)
    const tensionOsc = ctx.createOscillator();
    tensionOsc.type = 'triangle';
    tensionOsc.frequency.value = 62;
    const tensionGain = ctx.createGain();
    tensionGain.gain.value = 0;

    const tensionLfo = ctx.createOscillator();
    tensionLfo.type = 'sine';
    tensionLfo.frequency.value = 1.6;
    const tensionLfoGain = ctx.createGain();
    tensionLfoGain.gain.value = 0;
    tensionLfo.connect(tensionLfoGain);
    tensionLfoGain.connect(tensionGain.gain);

    tensionOsc.connect(tensionGain);
    tensionGain.connect(this.masterGain);
    tensionOsc.start();
    tensionLfo.start();

    this.windSource = windSrc;
    this.windFilter = windFilter;
    this.windGain = windGain;
    this.gustLfo = gustLfo;
    this.gustLfoGain = gustLfoGain;
    this.tensionOsc = tensionOsc;
    this.tensionLfo = tensionLfo;
    this.tensionLfoGain = tensionLfoGain;
    this.tensionGain = tensionGain;
    this.ambientReady = true;
  }

  private applyAmbient(): void {
    if (!this.ctx || !this.ambientReady) return;
    const now = this.ctx.currentTime;
    const alt = this.altitudeRatio;
    const dng = this.dangerRatio;
    this.lastAppliedAlt = alt;
    this.lastAppliedDanger = dng;

    if (this.windFilter && this.windGain) {
      this.windFilter.frequency.setTargetAtTime(140 + alt * 100, now, 0.3);
      this.windFilter.Q.setTargetAtTime(0.7, now, 0.3);
      this.windGain.gain.setTargetAtTime(0.008 + alt * 0.02, now, 0.35);
    }

    if (this.tensionGain && this.tensionLfo && this.tensionLfoGain && this.tensionOsc) {
      const chaseAmt = dng < 0.35 ? 0 : Math.min(1, (dng - 0.35) / 0.65);
      this.tensionOsc.frequency.setTargetAtTime(56 + chaseAmt * 18, now, 0.25);
      this.tensionLfo.frequency.setTargetAtTime(1.2 + chaseAmt * 2.0, now, 0.25);
      this.tensionGain.gain.setTargetAtTime(chaseAmt * 0.026, now, 0.25);
      this.tensionLfoGain.gain.setTargetAtTime(chaseAmt * 0.012, now, 0.25);
    }
  }

  private createNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    peakGain: number,
  ): void {
    if (!this.noiseBuffer || !this.masterGain) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
    }
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(startTime, Math.random() * 1.2, duration + 0.02);
  }

  private playJump(ctx: AudioContext, now: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.2);

    this.createNoiseBurst(ctx, now, 0.1, 'bandpass', 700, 1400, 1.4, 0.06);
  }

  private playLand(ctx: AudioContext, now: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.14);

    this.createNoiseBurst(ctx, now, 0.09, 'lowpass', 620, 180, 1.1, 0.2);
  }

  private playEat(ctx: AudioContext, now: number): void {
    // Three soft crunchy grass-graze bursts
    const offsets = [0, 0.11, 0.22];
    for (let i = 0; i < offsets.length; i++) {
      const t = now + offsets[i];
      this.createNoiseBurst(ctx, t, 0.085, 'bandpass', 1500 + i * 280, 900, 1.8, 0.14);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210 + i * 24, t);
      osc.frequency.exponentialRampToValueAtTime(130, t + 0.06);
      gain.gain.setValueAtTime(0.04, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.08);
    }
  }

  private playLick(ctx: AudioContext, now: number): void {
    // Wet playful mineral blip + delicate crystal shimmer
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(740, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.21);

    // Crystal sparkle harmonics
    [1318.5, 1760].forEach((freq, idx) => {
      const sOsc = ctx.createOscillator();
      const sGain = ctx.createGain();
      const t = now + 0.04 + idx * 0.05;
      sOsc.type = 'sine';
      sOsc.frequency.setValueAtTime(freq, t);
      sGain.gain.setValueAtTime(0.0001, t);
      sGain.gain.linearRampToValueAtTime(0.065, t + 0.015);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      sOsc.connect(sGain);
      sGain.connect(this.masterGain!);
      sOsc.start(t);
      sOsc.stop(t + 0.3);
    });
  }

  private playDrink(ctx: AudioContext, now: number): void {
    // Delicate soft splash noise burst
    this.createNoiseBurst(ctx, now, 0.24, 'bandpass', 1750, 720, 1.4, 0.13);

    // Three playful rising resonant sine-blip "glug-glug-glug" water-lapping tones
    const glugs = [
      { offset: 0.0, startFreq: 235, peakFreq: 420 },
      { offset: 0.13, startFreq: 295, peakFreq: 525 },
      { offset: 0.26, startFreq: 365, peakFreq: 660 },
    ];
    for (const glug of glugs) {
      const t = now + glug.offset;
      const dur = 0.115;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(glug.startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(glug.peakFreq, t + 0.068);
      osc.frequency.exponentialRampToValueAtTime(glug.peakFreq * 0.86, t + dur);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(glug.startFreq * 2.1, t);
      filter.frequency.exponentialRampToValueAtTime(glug.peakFreq * 2.8, t + 0.075);
      filter.Q.value = 5.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  private playBleat(ctx: AudioContext, now: number, pitchScale = 1): void {
    // Classic vibrato goat "maa!"
    const dur = 0.36;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = 360 * pitchScale;
    osc.frequency.setValueAtTime(base * 0.94, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.12, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(base * 0.88, now + dur);

    // 7-8 Hz goat vibrato
    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(8.5, now);
    vibGain.gain.setValueAtTime(22 * pitchScale, now);
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const formant = ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(980 * pitchScale, now);
    formant.frequency.exponentialRampToValueAtTime(1420 * pitchScale, now + 0.1);
    formant.frequency.exponentialRampToValueAtTime(860 * pitchScale, now + dur);
    formant.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.03);
    gain.gain.setValueAtTime(0.15, now + dur * 0.65);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    vib.start(now);
    osc.stop(now + dur + 0.02);
    vib.stop(now + dur + 0.02);
  }

  private playHeadbutt(ctx: AudioContext, now: number): void {
    // Punchy hollow wooden/horn CLACK!
    // 1. Sharp horn click
    const click = ctx.createOscillator();
    const clickFilter = ctx.createBiquadFilter();
    const clickGain = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(980, now);
    click.frequency.exponentialRampToValueAtTime(260, now + 0.045);
    clickFilter.type = 'bandpass';
    clickFilter.frequency.setValueAtTime(1350, now);
    clickFilter.Q.value = 2.6;
    clickGain.gain.setValueAtTime(0.32, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    click.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(this.masterGain!);
    click.start(now);
    click.stop(now + 0.07);

    // 2. Hollow skull/horn knock body
    const knock = ctx.createOscillator();
    const knockGain = ctx.createGain();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(280, now);
    knock.frequency.exponentialRampToValueAtTime(88, now + 0.14);
    knockGain.gain.setValueAtTime(0.34, now);
    knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    knock.connect(knockGain);
    knockGain.connect(this.masterGain!);
    knock.start(now);
    knock.stop(now + 0.18);

    // 3. Crisp impact snap noise
    this.createNoiseBurst(ctx, now, 0.055, 'highpass', 1100, 700, 1.2, 0.28);
  }

  private playKiss(ctx: AudioContext, now: number): void {
    // Warm delicate bell chime (major third + fifth)
    const notes = [659.25, 830.61, 987.77];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.075;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  private playHump(ctx: AudioContext, now: number): void {
    // Playful gentle rhythmic boop-bleat
    [0, 0.16].forEach((offset, i) => {
      const t = now + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const base = i === 0 ? 290 : 350;
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.38, t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(base * 0.92, t + 0.12);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  private playKidBorn(ctx: AudioContext, now: number): void {
    // Joyful rising pentatonic arpeggio + cute baby goat bleat
    const scale = [523.25, 587.33, 659.25, 783.99, 1046.5];
    scale.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      over.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      over.frequency.setValueAtTime(freq * 2, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

      const overGain = ctx.createGain();
      overGain.gain.value = 0.25;

      osc.connect(gain);
      over.connect(overGain);
      overGain.connect(gain);
      gain.connect(this.masterGain!);

      osc.start(t);
      over.start(t);
      osc.stop(t + 0.45);
      over.stop(t + 0.45);
    });

    // Sweet high-pitched kid maa
    this.playBleat(ctx, now + 0.34, 1.55);
  }

  private playWolfHowl(ctx: AudioContext, now: number): void {
    const dur = 1.25;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(510, now + 0.32);
    osc.frequency.setValueAtTime(515, now + 0.58);
    osc.frequency.exponentialRampToValueAtTime(340, now + dur);

    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    vib.type = 'sine';
    vib.frequency.value = 4.8;
    vibGain.gain.value = 6.5;
    vib.connect(vibGain);
    vibGain.connect(osc.frequency);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(580, now);
    filter.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.22);
    gain.gain.setValueAtTime(0.15, now + 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    vib.start(now);
    osc.stop(now + dur + 0.04);
    vib.stop(now + dur + 0.04);
  }

  private playLionSnarl(ctx: AudioContext, now: number): void {
    const dur = 0.52;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(102, now + dur);

    const rasp = ctx.createOscillator();
    const raspGain = ctx.createGain();
    rasp.type = 'square';
    rasp.frequency.value = 28;
    raspGain.gain.value = 24;
    rasp.connect(raspGain);
    raspGain.connect(osc.frequency);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + dur);
    filter.Q.value = 1.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    rasp.start(now);
    osc.stop(now + dur + 0.03);
    rasp.stop(now + dur + 0.03);

    this.createNoiseBurst(ctx, now, dur * 0.9, 'bandpass', 640, 280, 1.5, 0.1);
  }

  private playBearRoar(ctx: AudioContext, now: number): void {
    const dur = 0.78;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(118, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(54, now + dur);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(52, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + dur);
    filter.Q.value = 2.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.08);
    gain.gain.setValueAtTime(0.26, now + 0.36);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    sub.start(now);
    osc.stop(now + dur + 0.04);
    sub.stop(now + dur + 0.04);

    this.createNoiseBurst(ctx, now, dur, 'lowpass', 480, 160, 0.9, 0.14);
  }

  private playHurt(ctx: AudioContext, now: number): void {
    // Low thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.18);
    thumpGain.gain.setValueAtTime(0.34, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    thump.connect(thumpGain);
    thumpGain.connect(this.masterGain!);
    thump.start(now);
    thump.stop(now + 0.22);

    // Startled yelp
    const yelp = ctx.createOscillator();
    const yelpGain = ctx.createGain();
    yelp.type = 'sawtooth';
    yelp.frequency.setValueAtTime(520, now + 0.02);
    yelp.frequency.exponentialRampToValueAtTime(240, now + 0.22);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 2.5;
    yelpGain.gain.setValueAtTime(0.0001, now + 0.02);
    yelpGain.gain.linearRampToValueAtTime(0.16, now + 0.04);
    yelpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    yelp.connect(filter);
    filter.connect(yelpGain);
    yelpGain.connect(this.masterGain!);
    yelp.start(now + 0.02);
    yelp.stop(now + 0.26);
  }

  private playGameOver(ctx: AudioContext, now: number): void {
    // Descending solemn minor cadence
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.22;
      const dur = idx === notes.length - 1 ? 0.95 : 0.34;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    });
  }

  private playMineralRush(ctx: AudioContext, now: number): void {
    // Crystalline upward chord shimmer
    const notes = [523.25, 659.25, 783.99, 987.77, 1318.5, 1567.98];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.1, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }

  public dispose(): void {
    this.disposed = true;
    try {
      this.windSource?.stop();
      this.gustLfo?.stop();
      this.tensionOsc?.stop();
      this.tensionLfo?.stop();
    } catch {
      // Ignore already stopped nodes
    }
    this.windSource?.disconnect();
    this.windFilter?.disconnect();
    this.windGain?.disconnect();
    this.gustLfo?.disconnect();
    this.gustLfoGain?.disconnect();
    this.tensionOsc?.disconnect();
    this.tensionLfo?.disconnect();
    this.tensionLfoGain?.disconnect();
    this.tensionGain?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.ambientReady = false;
  }
}
