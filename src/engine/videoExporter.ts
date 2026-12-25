import type { HudSnapshot } from '../types/rhythm';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export class VerticalVideoExporter {
  private exportCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private active = false;
  private rafId = 0;

  private readonly width = 1080;
  private readonly height = 1920;

  constructor() {
    this.exportCanvas = document.createElement('canvas');
    this.exportCanvas.width = this.width;
    this.exportCanvas.height = this.height;
    this.ctx = this.exportCanvas.getContext('2d')!;
  }

  public isRecording(): boolean {
    return this.active;
  }

  public start(
    webglCanvas: HTMLCanvasElement,
    audioTrack: MediaStreamTrack | null,
    getHud: () => HudSnapshot,
    trackName: string,
    onDone: (blob: Blob, filename: string) => void,
    onError: (message: string) => void
  ): void {
    if (this.active) return;

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    if (!mimeType) {
      onError('Video recording is not supported in this browser.');
      return;
    }

    const stream = this.exportCanvas.captureStream(60);
    if (audioTrack) {
      stream.addTrack(audioTrack);
    }

    this.chunks = [];
    try {
      this.recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 10_000_000,
      });
    } catch {
      onError('Could not initialize video encoder.');
      return;
    }

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      const cleanName = trackName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 40);
      const filename = `BEATZONE_RHYTHM_${cleanName || 'track'}_1080x1920.webm`;
      onDone(blob, filename);
      this.active = false;
    };

    this.active = true;
    this.recorder.start(250);

    const drawLoop = () => {
      if (!this.active) return;
      this.compositeFrame(webglCanvas, getHud());
      this.rafId = requestAnimationFrame(drawLoop);
    };
    drawLoop();
  }

  public stop(): void {
    if (!this.active) return;
    cancelAnimationFrame(this.rafId);
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
  }

  private compositeFrame(webglCanvas: HTMLCanvasElement, hud: HudSnapshot): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.fillStyle = '#04050e';
    ctx.fillRect(0, 0, w, h);

    // Draw WebGL 9:16 canvas with center-cover crop
    const srcW = webglCanvas.width;
    const srcH = webglCanvas.height;
    if (srcW > 0 && srcH > 0) {
      const srcAspect = srcW / srcH;
      const dstAspect = w / h;
      let dx = 0;
      let dy = 0;
      let dw = w;
      let dh = h;
      if (srcAspect > dstAspect) {
        dw = h * srcAspect;
        dx = (w - dw) * 0.5;
      } else {
        dh = w / srcAspect;
        dy = (h - dh) * 0.5;
      }
      ctx.drawImage(webglCanvas, dx, dy, dw, dh);
    }

    // Subtle top vignette for crisp HUD legibility
    const topGrad = ctx.createLinearGradient(0, 0, 0, 320);
    topGrad.addColorStop(0, 'rgba(4,5,14,0.72)');
    topGrad.addColorStop(1, 'rgba(4,5,14,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, w, 320);

    // Brand header
    ctx.textAlign = 'center';
    ctx.font = '700 44px "Chakra Petch", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('BEATZONE RHYTHM', w * 0.5, 92);

    // Thin top progress track
    const barW = 860;
    const barX = (w - barW) * 0.5;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(barX, 118, barW, 6);
    const progGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    progGrad.addColorStop(0, '#00e5ff');
    progGrad.addColorStop(0.5, '#a855f7');
    progGrad.addColorStop(1, '#ff2a9d');
    ctx.fillStyle = progGrad;
    ctx.fillRect(barX, 118, barW * Math.max(0, Math.min(1, hud.progress)), 6);

    // Time & BPM readout
    ctx.font = '600 26px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(226, 232, 255, 0.85)';
    ctx.fillText(
      `${formatClock(hud.currentTime)} / ${formatClock(hud.duration)}   ·   ${Math.round(hud.bpm)} BPM`,
      w * 0.5,
      166
    );

    // Score (left)
    ctx.textAlign = 'left';
    ctx.font = '700 64px "JetBrains Mono", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(hud.score.toLocaleString('en-US'), 72, 286);
    ctx.font = '600 22px "Chakra Petch", sans-serif';
    ctx.fillStyle = 'rgba(0, 229, 255, 0.9)';
    ctx.fillText('SCORE', 74, 318);

    // Multiplier & Combo (right)
    ctx.textAlign = 'right';
    ctx.font = '700 64px "Chakra Petch", sans-serif';
    ctx.fillStyle = '#ff63c3';
    ctx.fillText(`${hud.multiplier}X`, w - 72, 286);
    ctx.font = '600 26px "JetBrains Mono", monospace';
    ctx.fillStyle = '#d8e6ff';
    ctx.fillText(`${hud.combo} COMBO`, w - 74, 322);

    // Dynamic per-lane floating judgments above hit horizon
    const laneXs = [151, 410, 670, 929];
    const nowMs = performance.now();
    ctx.textAlign = 'center';
    for (let i = 0; i < hud.floatingFeedbacks.length; i++) {
      const fb = hud.floatingFeedbacks[i];
      const age = (nowMs - fb.createdAt) / 560;
      if (age < 0 || age > 1) continue;
      const alpha = age < 0.2 ? age / 0.2 : Math.max(0, 1 - (age - 0.2) / 0.8);
      const y = 1140 - age * 88;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '700 46px "Chakra Petch", sans-serif';
      ctx.fillStyle =
        fb.judgment === 'PERFECT'
          ? '#00f0ff'
          : fb.judgment === 'GREAT'
            ? '#c084fc'
            : fb.judgment === 'GOOD'
              ? '#fbbf24'
              : '#fb7185';
      ctx.fillText(fb.judgment, laneXs[fb.lane] ?? w * 0.5, y);
      if (fb.points > 0) {
        ctx.font = '600 24px "JetBrains Mono", monospace';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(`+${fb.points.toLocaleString('en-US')}`, laneXs[fb.lane] ?? w * 0.5, y + 30);
      }
      ctx.restore();
    }

    // Drop banner callout
    if (hud.dropBannerText) {
      ctx.textAlign = 'center';
      ctx.font = '700 68px "Chakra Petch", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(hud.dropBannerText, w * 0.5, 520);
    }
  }
}
