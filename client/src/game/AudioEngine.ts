import { KartState } from '@bumper-blitz/shared';

/**
 * Hybrid Web Audio engine:
 * - Loads Kenney MIT-licensed OGG samples (`engine.ogg`, `skid.ogg`, `impact.ogg`)
 * - Falls back seamlessly to procedural synth if samples haven't decoded yet
 * - Keeps punchy synthesized pickup chimes, weapon shots, explosion booms, & kill fanfare
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private driftGain: GainNode | null = null;

  private engineSampleSrc: AudioBufferSourceNode | null = null;
  private engineSampleGain: GainNode | null = null;
  private skidSampleGain: GainNode | null = null;
  private impactBuffer: AudioBuffer | null = null;
  private hasRealEngine = false;
  private hasRealSkid = false;

  private noiseBuffer: AudioBuffer | null = null;
  private readonly sfxBuffers = new Map<string, AudioBuffer>();
  private muted = false;
  private wasBoosting = false;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();

    // Shared white-noise buffer for fallback skid & explosion booms
    const len = this.ctx.sampleRate * 1.5;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Fallback synth engine
    this.engineOscA = this.ctx.createOscillator();
    this.engineOscB = this.ctx.createOscillator();
    this.engineOscA.type = 'sawtooth';
    this.engineOscB.type = 'triangle';
    this.engineOscA.frequency.value = 62;
    this.engineOscB.frequency.value = 124;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;

    this.engineOscA.connect(filter);
    this.engineOscB.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.ctx.destination);
    this.engineOscA.start();
    this.engineOscB.start();

    // Fallback synth drift channel
    const driftSrc = this.ctx.createBufferSource();
    driftSrc.buffer = this.noiseBuffer;
    driftSrc.loop = true;

    const driftFilter = this.ctx.createBiquadFilter();
    driftFilter.type = 'bandpass';
    driftFilter.frequency.value = 1600;
    driftFilter.Q.value = 4.5;

    this.driftGain = this.ctx.createGain();
    this.driftGain.gain.value = 0;

    driftSrc.connect(driftFilter);
    driftFilter.connect(this.driftGain);
    this.driftGain.connect(this.ctx.destination);
    driftSrc.start();

    void this.loadKenneyAudio();
  }

  private async loadKenneyAudio(): Promise<void> {
    if (!this.ctx) return;
    const decode = async (url: string): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        return await this.ctx!.decodeAudioData(arr);
      } catch {
        return null;
      }
    };

    const sfxUrls: Record<string, string> = {
      mg: '/audio/sfx/blaster.mp3',
      bullet: '/audio/sfx/shot1.wav',
      cannon: '/audio/sfx/shotgun.wav',
      rocket: '/audio/sfx/lazer.wav',
      explode: '/audio/sfx/explosion.mp3',
      nuke: '/audio/sfx/explode1.wav',
      pickup: '/audio/sfx/pickup.wav',
      hit: '/audio/sfx/boss_hit.wav',
      ping: '/audio/sfx/p-ping.mp3',
      spikey: '/audio/sfx/sword.mp3',
      ui_click: '/audio/sfx/menu_select.mp3',
      ui_tab: '/audio/sfx/menu_switch.mp3',
    };

    const [engineBuf, skidBuf, impactBuf, ...sfxDecoded] = await Promise.all([
      decode('/audio/engine.ogg'),
      decode('/audio/skid.ogg'),
      decode('/audio/impact.ogg'),
      ...Object.values(sfxUrls).map((u) => decode(u)),
    ]);

    Object.keys(sfxUrls).forEach((key, idx) => {
      const buf = sfxDecoded[idx];
      if (buf) this.sfxBuffers.set(key, buf);
    });

    if (!this.ctx) return;

    if (engineBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = engineBuf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
      this.engineSampleSrc = src;
      this.engineSampleGain = gain;
      this.hasRealEngine = true;
      this.engineGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }

    if (skidBuf) {
      const src = this.ctx.createBufferSource();
      src.buffer = skidBuf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();
      this.skidSampleGain = gain;
      this.hasRealSkid = true;
      this.driftGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }

    if (impactBuf) {
      this.impactBuffer = impactBuf;
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted && this.ctx) {
      this.engineGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      this.driftGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      this.engineSampleGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      this.skidSampleGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public update(kart: KartState): void {
    if (!this.ctx || !this.engineOscA || !this.engineOscB || !this.engineGain || !this.driftGain) return;
    if (this.muted || !kart.alive) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.driftGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.engineSampleGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      this.skidSampleGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      return;
    }

    const speedRatio = Math.min(1.5, Math.abs(kart.speed) / 20);
    const drifting = kart.driftDir !== 0 && Math.abs(kart.speed) > 6;
    const isMano = kart.characterId === 'mano';
    const isHarish = kart.characterId === 'harish';
    const pitchBias = isMano ? 0.85 : isHarish ? 0.68 : 1.0;
    const volBias = isMano ? 0.55 : isHarish ? 1.15 : 1.0;

    if (this.hasRealEngine && this.engineSampleSrc && this.engineSampleGain) {
      const rate = (0.72 + speedRatio * 0.78 + (kart.boostTimer > 0 ? 0.25 : 0)) * pitchBias;
      this.engineSampleSrc.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.06);
      this.engineSampleGain.gain.setTargetAtTime((0.06 + speedRatio * 0.07) * volBias, this.ctx.currentTime, 0.08);
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    } else {
      const freq = (55 + speedRatio * 90 + (kart.boostTimer > 0 ? 42 : 0)) * pitchBias;
      const vol = (0.02 + speedRatio * 0.03) * volBias;
      this.engineOscA.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.05);
      this.engineOscB.frequency.setTargetAtTime(freq * 1.99, this.ctx.currentTime, 0.05);
      this.engineGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.08);
    }

    if (this.hasRealSkid && this.skidSampleGain) {
      this.skidSampleGain.gain.setTargetAtTime(drifting ? 0.12 : 0, this.ctx.currentTime, 0.04);
      this.driftGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    } else {
      this.driftGain.gain.setTargetAtTime(drifting ? 0.032 : 0, this.ctx.currentTime, 0.04);
    }

    const boosting = kart.boostTimer > 0;
    if (boosting && !this.wasBoosting) {
      this.playBoostWhoosh();
    }
    this.wasBoosting = boosting;
  }

  private playSample(key: string, volume = 0.25, rate = 1): boolean {
    if (!this.ctx || this.muted) return false;
    const buf = this.sfxBuffers.get(key);
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
    return true;
  }

  public playUiClick(): void {
    this.playSample('ui_click', 0.16, 1.0);
  }

  public playUiTab(): void {
    this.playSample('ui_tab', 0.18, 1.0);
  }

  public playImpact(): void {
    if (!this.ctx || this.muted || !this.impactBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.impactBuffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.22;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  public playHeartHorn(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const tones = [
      { f: 523.25, start: 0, dur: 0.11 },
      { f: 659.25, start: 0.13, dur: 0.18 },
    ];
    for (const t of tones) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(t.f, now + t.start);
      gain.gain.setValueAtTime(0.085, now + t.start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + t.start + t.dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
    }
  }

  public playSqueakyHorn(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1280, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(740, now + 0.16);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playCartoonLaugh(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [520, 620, 540, 680].forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.07;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.18, t + 0.05);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.075);
    });
  }

  public playAirHorn(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    for (const f of [220, 277.18, 330]) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.48);
    }
  }

  public playCheerChime(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.05;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.08, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playRadarPing(): void {
    if (this.playSample('ping', 0.22, 1.0)) return;
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(1620, now + 0.12);
    gain.gain.setValueAtTime(0.085, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playFreezeSound(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    [1320, 1760, 2349].forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.04;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  private playBoostWhoosh(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.22);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(now + 0.3);
  }

  public playPickupChime(): void {
    if (this.playSample('pickup', 0.24, 1.0)) return;
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  public playFireSound(
    kind:
      | 'rocket'
      | 'homing'
      | 'mg'
      | 'bullet'
      | 'cannon'
      | 'grenuke'
      | 'snowball'
      | 'mine'
      | 'spikey'
      | 'invincible'
      | 'power'
  ): void {
    if (!this.ctx || this.muted) return;

    if (kind === 'mg' && this.playSample('mg', 0.18, 0.96 + Math.random() * 0.1)) return;
    if (kind === 'bullet' && this.playSample('bullet', 0.22, 1.05)) return;
    if (kind === 'cannon' && this.playSample('cannon', 0.26, 0.92)) return;
    if ((kind === 'rocket' || kind === 'homing') && this.playSample('rocket', 0.24, kind === 'homing' ? 1.15 : 0.95)) return;
    if (kind === 'spikey' && this.playSample('spikey', 0.25, 1.0)) return;
    if (kind === 'snowball') {
      this.playFreezeSound();
      return;
    }
    if (kind === 'invincible') {
      this.playCheerChime();
      return;
    }

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    if (kind === 'mg' || kind === 'bullet') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(kind === 'bullet' ? 520 : 340, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.06);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(now + 0.08);
      return;
    }

    if (kind === 'mine' || kind === 'grenuke') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(kind === 'grenuke' ? 320 : 420, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(now + 0.18);
      return;
    }

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.22);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(now + 0.26);
  }

  public playExplosion(radius = 4): void {
    if (!this.ctx || this.muted) return;
    if (radius >= 15) {
      this.playSample('nuke', 0.38, 0.85);
    } else {
      this.playSample('explode', 0.26, 0.95 + Math.random() * 0.1);
    }
    this.playImpact();
    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(radius >= 15 ? 700 : 900, now);
    filter.frequency.exponentialRampToValueAtTime(75, now + (radius >= 15 ? 0.85 : 0.42));
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(radius >= 15 ? 0.24 : 0.14, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + (radius >= 15 ? 0.9 : 0.45));
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + (radius >= 15 ? 0.92 : 0.46));

    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(radius >= 15 ? 95 : 135, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + (radius >= 15 ? 0.65 : 0.28));
    sGain.gain.setValueAtTime(radius >= 15 ? 0.22 : 0.14, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + (radius >= 15 ? 0.7 : 0.3));
    sub.connect(sGain);
    sGain.connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + (radius >= 15 ? 0.72 : 0.32));
  }

  public playHitConfirm(): void {
    if (!this.ctx || this.muted) return;
    this.playSample('hit', 0.2, 1.15);
    this.playImpact();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(1380, now + 0.06);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playKillFanfare(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = [587.33, 880, 1174.66];
    chord.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }
}
