import type { AudioAnalysisResult, LiveAudioFrame, SectionType } from '../types/rhythm';

export class LiveAudioEngine {
  private audioEl: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private bins: Float32Array = new Float32Array(32);

  private smoothKick = 0;
  private smoothBass = 0;
  private smoothSnare = 0;
  private smoothHihat = 0;
  private smoothEnergy = 0;
  private smoothDrop = 0;

  private prevKickRaw = 0;
  private prevSnareRaw = 0;
  private prevHihatRaw = 0;

  private currentUrl: string | null = null;
  private ownsUrl = false;
  private volume = 0.9;

  private onEndedCallback: (() => void) | null = null;

  constructor() {
    this.audioEl = document.createElement('audio');
    this.audioEl.preload = 'auto';
    this.audioEl.crossOrigin = 'anonymous';
    this.audioEl.addEventListener('ended', () => {
      this.onEndedCallback?.();
    });
  }

  public setOnEnded(cb: () => void): void {
    this.onEndedCallback = cb;
  }

  public loadUrl(url: string, ownsObjectUrl = false): void {
    this.stop();
    if (this.currentUrl && this.ownsUrl) {
      URL.revokeObjectURL(this.currentUrl);
    }
    this.currentUrl = url;
    this.ownsUrl = ownsObjectUrl;
    this.audioEl.src = url;
    this.audioEl.currentTime = 0;
    this.audioEl.load();
  }

  private ensureGraph(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    this.sourceNode = this.ctx.createMediaElementSource(this.audioEl);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.62;
    this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.volume;

    this.streamDest = this.ctx.createMediaStreamDestination();

    this.sourceNode.connect(this.analyser);
    this.analyser.connect(this.gainNode);
    this.gainNode.connect(this.ctx.destination);
    // Feed exact original audio cleanly to MediaStream for 1080x1920 video export
    this.gainNode.connect(this.streamDest);
  }

  public getRecordingAudioTrack(): MediaStreamTrack | null {
    this.ensureGraph();
    const tracks = this.streamDest?.stream.getAudioTracks();
    return tracks && tracks.length > 0 ? tracks[0] : null;
  }

  public async play(): Promise<void> {
    this.ensureGraph();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.audioEl.play();
  }

  public pause(): void {
    this.audioEl.pause();
  }

  public stop(): void {
    this.audioEl.pause();
    if (this.audioEl.readyState > 0) {
      this.audioEl.currentTime = 0;
    }
    this.resetEnvelopes();
  }

  public seek(timeSec: number): void {
    const dur = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
    this.audioEl.currentTime = Math.max(0, Math.min(dur || timeSec, timeSec));
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode) {
      this.gainNode.gain.value = this.volume;
    } else {
      this.audioEl.volume = this.volume;
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public getCurrentTime(): number {
    return this.audioEl.currentTime || 0;
  }

  public getDuration(): number {
    return Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
  }

  public isPlaying(): boolean {
    return !this.audioEl.paused && !this.audioEl.ended;
  }

  private resetEnvelopes(): void {
    this.smoothKick = 0;
    this.smoothBass = 0;
    this.smoothSnare = 0;
    this.smoothHihat = 0;
    this.smoothEnergy = 0;
    this.smoothDrop = 0;
    this.prevKickRaw = 0;
    this.prevSnareRaw = 0;
    this.prevHihatRaw = 0;
    this.bins.fill(0);
  }

  public sampleFrame(analysis: AudioAnalysisResult | null, dt: number): LiveAudioFrame {
    const time = this.getCurrentTime();
    const duration = analysis?.duration || this.getDuration() || 1;
    const decay = Math.exp(-Math.min(0.1, dt) * 9.5);
    const fastDecay = Math.exp(-Math.min(0.1, dt) * 18.0);

    let kickRaw = 0;
    let bassRaw = 0;
    let snareRaw = 0;
    let hihatRaw = 0;
    let energyRaw = 0;

    if (this.analyser && this.isPlaying()) {
      this.analyser.getByteFrequencyData(this.freqData);
      const sr = this.ctx?.sampleRate || 48000;
      const binHz = sr / this.analyser.fftSize;

      // Kick 40..115 Hz
      let kSum = 0;
      let kCount = 0;
      // Bass 55..190 Hz
      let bSum = 0;
      let bCount = 0;
      // Snare 650..2600 Hz
      let sSum = 0;
      let sCount = 0;
      // Hi-hat 5200..11500 Hz
      let hSum = 0;
      let hCount = 0;
      // Overall energy
      let eSum = 0;

      const count = this.freqData.length;
      for (let i = 0; i < count; i++) {
        const hz = i * binHz;
        const v = this.freqData[i] / 255;
        eSum += v;
        if (hz >= 38 && hz <= 118) {
          kSum += v;
          kCount++;
        }
        if (hz >= 52 && hz <= 195) {
          bSum += v;
          bCount++;
        }
        if (hz >= 650 && hz <= 2700) {
          sSum += v;
          sCount++;
        }
        if (hz >= 5200 && hz <= 12000) {
          hSum += v;
          hCount++;
        }
      }

      kickRaw = kCount > 0 ? kSum / kCount : 0;
      bassRaw = bCount > 0 ? bSum / bCount : 0;
      snareRaw = sCount > 0 ? sSum / sCount : 0;
      hihatRaw = hCount > 0 ? hSum / hCount : 0;
      energyRaw = eSum / count;

      // Logarithmic 32-band mapping for crisp side equalizer towers
      for (let i = 0; i < 32; i++) {
        const t0 = Math.pow(i / 32, 1.85);
        const t1 = Math.pow((i + 1) / 32, 1.85);
        const i0 = Math.min(count - 1, Math.floor(1 + t0 * (count * 0.72)));
        const i1 = Math.max(i0 + 1, Math.min(count, Math.ceil(1 + t1 * (count * 0.72))));
        let peak = 0;
        for (let j = i0; j < i1; j++) {
          const val = this.freqData[j] / 255;
          if (val > peak) peak = val;
        }
        const smoothed = Math.max(peak, this.bins[i] * decay);
        this.bins[i] = smoothed;
      }
    } else {
      // Decay cleanly when paused
      for (let i = 0; i < 32; i++) {
        this.bins[i] *= decay;
      }
    }

    // Transient emphasis so kicks & snares visibly punch the 3D scene
    const kickTransient = Math.max(0, (kickRaw - this.prevKickRaw) * 2.8);
    const snareTransient = Math.max(0, (snareRaw - this.prevSnareRaw) * 3.1);
    const hihatTransient = Math.max(0, (hihatRaw - this.prevHihatRaw) * 3.4);

    this.prevKickRaw = kickRaw;
    this.prevSnareRaw = snareRaw;
    this.prevHihatRaw = hihatRaw;

    this.smoothKick = Math.min(1, Math.max(kickRaw * 0.92 + kickTransient * 0.55, this.smoothKick * decay));
    this.smoothBass = Math.min(1, Math.max(bassRaw, this.smoothBass * decay));
    this.smoothSnare = Math.min(1, Math.max(snareRaw * 0.7 + snareTransient, this.smoothSnare * fastDecay));
    this.smoothHihat = Math.min(1, Math.max(hihatRaw * 0.65 + hihatTransient, this.smoothHihat * fastDecay));
    this.smoothEnergy = Math.min(1, Math.max(energyRaw * 1.45, this.smoothEnergy * decay));

    let section: SectionType = 'groove';
    let targetDrop = 0;
    let beatPhase = 0;

    if (analysis) {
      const sec = analysis.sections.find((s) => time >= s.start && time < s.end);
      if (sec) {
        section = sec.type;
        if (sec.type === 'drop') targetDrop = 1;
        else if (sec.type === 'build') targetDrop = 0.4;
      }
      const rel = (time - analysis.beatOffset) / analysis.beatPeriod;
      beatPhase = ((rel % 1) + 1) % 1;
    }

    const dropRate = 1 - Math.exp(-Math.min(0.1, dt) * 3.5);
    this.smoothDrop += (targetDrop - this.smoothDrop) * dropRate;

    return {
      time,
      duration,
      kick: this.smoothKick,
      bass: this.smoothBass,
      snare: this.smoothSnare,
      hihat: this.smoothHihat,
      energy: this.smoothEnergy,
      bins: this.bins,
      section,
      dropIntensity: this.smoothDrop,
      beatPhase,
    };
  }

  public dispose(): void {
    this.stop();
    if (this.currentUrl && this.ownsUrl) {
      URL.revokeObjectURL(this.currentUrl);
      this.currentUrl = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
