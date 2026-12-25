import { Play, RotateCcw, Upload, Download, Sparkles } from 'lucide-react';
import {
  LANE_CONFIGS,
  type FloatingFeedback,
  type HudSnapshot,
  type LaneIndex,
  type PlayMode,
} from '../types/rhythm';

interface GameHudProps {
  hud: HudSnapshot;
  mode: PlayMode;
  isPlaying: boolean;
  isLoaded: boolean;
  isAnalyzing: boolean;
  hasStartedOnce: boolean;
  trackName: string;
  lanePressed: [boolean, boolean, boolean, boolean];
  cleanView: boolean;
  onStartPlay: () => void;
  onStartShowcase: () => void;
  onReplay: () => void;
  onUploadClick: () => void;
  onExportClick: () => void;
  onLaneDown: (lane: LaneIndex) => void;
  onLaneUp: (lane: LaneIndex) => void;
  errorMessage: string | null;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function feedbackStyle(fb: FloatingFeedback): string {
  switch (fb.judgment) {
    case 'PERFECT':
      return 'text-[#00f0ff] drop-shadow-[0_0_16px_rgba(0,240,255,0.95)]';
    case 'GREAT':
      return 'text-[#d8b4fe] drop-shadow-[0_0_14px_rgba(168,85,247,0.9)]';
    case 'GOOD':
      return 'text-[#fde047] drop-shadow-[0_0_12px_rgba(250,204,21,0.85)]';
    default:
      return 'text-[#fb7185] drop-shadow-[0_0_12px_rgba(251,113,133,0.85)]';
  }
}

const LANE_LEFT_PERCENT = ['14%', '38%', '62%', '86%'] as const;

export function GameHud({
  hud,
  mode,
  isPlaying,
  isLoaded,
  isAnalyzing,
  hasStartedOnce,
  trackName,
  lanePressed,
  cleanView,
  onStartPlay,
  onStartShowcase,
  onReplay,
  onUploadClick,
  onExportClick,
  onLaneDown,
  onLaneUp,
  errorMessage,
}: GameHudProps) {
  const sectionLabel =
    hud.section === 'drop'
      ? 'Drop'
      : hud.section === 'build'
        ? 'Build'
        : hud.section === 'break'
          ? 'Break'
          : hud.section === 'intro'
            ? 'Intro'
            : hud.section === 'outro'
              ? 'Outro'
              : 'Groove';

  // Combo progress arc inside current multiplier tier (0..1)
  const tierStart =
    hud.combo >= 50 ? 50 : hud.combo >= 30 ? 30 : hud.combo >= 15 ? 15 : hud.combo >= 5 ? 5 : 0;
  const tierEnd =
    hud.combo >= 50 ? 50 : hud.combo >= 30 ? 50 : hud.combo >= 15 ? 30 : hud.combo >= 5 ? 15 : 5;
  const tierProgress =
    hud.multiplier >= 8 ? 1 : (hud.combo - tierStart) / Math.max(1, tierEnd - tierStart);
  const arcRadius = 26;
  const arcCirc = 2 * Math.PI * arcRadius;
  const arcOffset = arcCirc * (1 - Math.max(0, Math.min(1, tierProgress)));

  const multStroke =
    hud.multiplier >= 8
      ? '#00f5ff'
      : hud.multiplier >= 4
        ? '#ff2a9d'
        : hud.multiplier >= 2
          ? '#a855f7'
          : '#00e5ff';

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between overflow-hidden">
      {/* Subtle top gradient scrim for legible HUD text */}
      <div
        className="w-full px-4 pt-3 pb-6"
        style={{
          background:
            'linear-gradient(180deg, rgba(4,5,14,0.82) 0%, rgba(4,5,14,0.38) 68%, rgba(4,5,14,0) 100%)',
        }}
      >
        {/* Minimal centered brand & progress bar */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="font-display text-[16px] font-bold tracking-[0.16em] text-white whitespace-nowrap">
            BEATZONE RHYTHM
          </div>

          <div className="h-[3px] w-full max-w-[92%] overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full transition-[width] duration-100 ease-linear"
              style={{
                width: `${Math.max(0, Math.min(100, hud.progress * 100))}%`,
                background: 'linear-gradient(90deg, #00e5ff 0%, #a855f7 52%, #ff2a9d 100%)',
              }}
            />
          </div>

          {/* Unboxed typographic metadata row */}
          <div className="flex items-center gap-2 text-[11px] font-medium text-indigo-100/80 whitespace-nowrap">
            <span className="font-mono-num">
              {formatClock(hud.currentTime)} / {formatClock(hud.duration)}
            </span>
            <span aria-hidden="true" className="text-white/35">
              ·
            </span>
            <span className="font-mono-num">
              {hud.bpm > 0 ? `${Math.round(hud.bpm)} BPM` : '— BPM'}
            </span>
            <span aria-hidden="true" className="text-white/35">
              ·
            </span>
            <span className={hud.section === 'drop' ? 'text-[#ff70c8] font-semibold' : ''}>
              {sectionLabel}
            </span>
          </div>
        </div>

        {/* Real-time Score Counter (left) & Combo Multiplier Arc (right) */}
        {hasStartedOnce && (
          <div className="mt-2.5 flex items-start justify-between px-1">
            <div className="relative flex flex-col leading-none">
              <div className="flex items-baseline gap-2">
                <span
                  key={`score-${hud.scorePulseId}`}
                  className="bz-score-pop-anim inline-block origin-left font-mono-num text-[27px] font-bold tracking-tight text-white"
                  style={{
                    textShadow: '0 0 14px rgba(0,229,255,0.52)',
                  }}
                >
                  {hud.score.toLocaleString('en-US')}
                </span>
                {hud.lastPointsDelta > 0 && hud.scorePulseId > 0 && (
                  <span
                    key={`delta-${hud.scorePulseId}`}
                    className="bz-delta-pop-anim font-mono-num text-[12px] font-bold text-[#67f3ff]"
                    style={{ textShadow: '0 0 10px rgba(0,229,255,0.85)' }}
                  >
                    +{hud.lastPointsDelta.toLocaleString('en-US')}
                  </span>
                )}
              </div>
              <span className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.12em] text-cyan-300/90">
                <span>Score</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span className="font-mono-num text-indigo-100/85">{hud.accuracy.toFixed(1)}%</span>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex flex-col items-end leading-none">
                <span
                  key={`combo-${hud.combo}`}
                  className={`font-mono-num text-[22px] font-bold text-white ${
                    hud.combo > 0 ? 'bz-score-pop-anim inline-block origin-right' : ''
                  }`}
                >
                  {hud.combo}
                </span>
                <span className="mt-1 text-[10px] font-semibold tracking-[0.12em] text-fuchsia-300/90">
                  {hud.multiplier >= 8 ? 'Max Combo' : 'Combo'}
                </span>
              </div>
              <div
                key={`mult-${hud.multiplierLevelUpId}`}
                className={`relative flex h-[62px] w-[62px] items-center justify-center ${
                  hud.multiplierLevelUpId > 0 ? 'bz-mult-pop-anim' : ''
                }`}
              >
                <svg className="h-[62px] w-[62px] -rotate-90" viewBox="0 0 60 60">
                  <circle
                    cx="30"
                    cy="30"
                    r={arcRadius}
                    fill="rgba(4,6,18,0.45)"
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="4"
                  />
                  <circle
                    cx="30"
                    cy="30"
                    r={arcRadius}
                    fill="none"
                    stroke={multStroke}
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeDasharray={arcCirc}
                    strokeDashoffset={arcOffset}
                    style={{
                      filter: `drop-shadow(0 0 6px ${multStroke})`,
                    }}
                  />
                </svg>
                <span
                  className="absolute font-display text-[17px] font-bold text-white"
                  style={{ textShadow: `0 0 12px ${multStroke}` }}
                >
                  {hud.multiplier}x
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Dynamic Drop Banner */}
      {hud.dropBannerText && !hud.isFinished && (
        <div
          key={`drop-${hud.dropBannerId}`}
          className="bz-drop-anim absolute left-1/2 top-[27%] whitespace-nowrap font-display text-[32px] font-bold tracking-[0.18em] text-white"
          style={{
            textShadow: '0 0 28px rgba(255,42,157,0.9), 0 0 12px rgba(0,229,255,0.8)',
          }}
        >
          {hud.dropBannerText}
        </div>
      )}

      {/* Per-lane Floating Hit Judgment Feedback (Perfect / Great / Good / Miss + points) */}
      {!hud.isFinished && (
        <div className="pointer-events-none absolute inset-x-0 top-[56%] h-24">
          {hud.floatingFeedbacks.map((fb) => (
            <div
              key={fb.id}
              className={`bz-lane-float-anim absolute top-1/2 flex flex-col items-center whitespace-nowrap ${feedbackStyle(
                fb
              )}`}
              style={{ left: LANE_LEFT_PERCENT[fb.lane] }}
            >
              <span className="font-display text-[18px] sm:text-[20px] font-bold tracking-[0.12em] leading-none">
                {fb.judgment}
              </span>
              {fb.points > 0 && (
                <span className="mt-0.5 font-mono-num text-[10px] font-semibold text-white/90">
                  +{fb.points.toLocaleString('en-US')}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Direct invisible 4-lane tap hit zones over the lower highway in Play mode */}
      {!cleanView && mode === 'play' && isPlaying && !hud.isFinished && (
        <div className="pointer-events-auto absolute inset-x-0 top-[42%] bottom-16 grid grid-cols-4">
          {LANE_CONFIGS.map((lane) => (
            <div
              key={`hit-zone-${lane.index}`}
              onPointerDown={(e) => {
                e.preventDefault();
                onLaneDown(lane.index);
              }}
              onPointerUp={() => onLaneUp(lane.index)}
              onPointerLeave={() => onLaneUp(lane.index)}
              onPointerCancel={() => onLaneUp(lane.index)}
              className="h-full w-full touch-none cursor-pointer"
              aria-label={`Lane ${lane.keyLabel}`}
            />
          ))}
        </div>
      )}

      {/* Initial Start / Audio Load Overlay */}
      {!hasStartedOnce && !hud.isFinished && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center px-5 text-center">
          <div
            className="flex w-full max-w-[320px] flex-col items-center gap-3.5 rounded-2xl border border-cyan-400/35 p-6"
            style={{ background: 'rgba(6, 8, 22, 0.88)' }}
          >
            <div className="flex flex-col gap-1">
              <h1 className="font-display text-[28px] font-bold tracking-[0.1em] text-white leading-tight">
                BEATZONE RHYTHM
              </h1>
              <p className="text-[12px] text-indigo-200/80 truncate max-w-[260px]">
                {isAnalyzing ? 'Analyzing audio beats…' : errorMessage || trackName || 'Ready to play'}
              </p>
            </div>

            {isLoaded && !isAnalyzing && (
              <div className="flex items-center gap-2 text-[11px] font-mono-num text-cyan-300/90">
                <span>{Math.round(hud.bpm)} BPM</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span>{hud.totalNotes} notes</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span>{formatClock(hud.duration)}</span>
              </div>
            )}

            <button
              type="button"
              onClick={onStartPlay}
              disabled={!isLoaded || isAnalyzing}
              className="flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 font-display text-[15px] font-bold tracking-[0.12em] text-[#050611] transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
              style={{
                background: 'linear-gradient(90deg, #00e5ff 0%, #c084fc 52%, #ff2a9d 100%)',
              }}
            >
              <Play className="h-4 w-4 fill-current" />
              <span>{isAnalyzing ? 'Analyzing…' : 'Start Playing'}</span>
            </button>

            <button
              type="button"
              onClick={onStartShowcase}
              disabled={!isLoaded || isAnalyzing}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-400/35 bg-fuchsia-500/12 px-4 py-2.5 text-[12px] font-semibold text-fuchsia-100 transition-colors hover:bg-fuchsia-500/22 disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Auto Showcase Mode</span>
            </button>

            <button
              type="button"
              onClick={onUploadClick}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-[12px] font-medium text-indigo-100 transition-colors hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Audio or MP4</span>
            </button>

            <div className="text-[11px] text-indigo-200/60">
              Keys: <span className="font-mono-num text-white/85">D F J K</span> or tap lanes
            </div>
          </div>
        </div>
      )}

      {/* Finale Summary Overlay */}
      {hud.isFinished && (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center px-6">
          <div
            className="bz-finale-anim flex w-full max-w-[330px] flex-col items-center gap-4 rounded-2xl border border-fuchsia-400/45 p-6 text-center"
            style={{
              background:
                'radial-gradient(circle at 50% 0%, rgba(168,85,247,0.34), rgba(6,7,20,0.92) 68%)',
              boxShadow: '0 0 60px rgba(168, 85, 247, 0.35)',
            }}
          >
            <div className="flex flex-col gap-0.5">
              <h2
                className="font-display text-[32px] font-bold tracking-[0.12em] text-white"
                style={{ textShadow: '0 0 22px rgba(0,229,255,0.75)' }}
              >
                {hud.accuracy >= 88 ? 'COMPLETE' : 'TRACK DONE'}
              </h2>
              <p className="text-[11px] font-semibold tracking-[0.14em] text-fuchsia-200/85">
                {trackName}
              </p>
            </div>

            <div className="flex w-full flex-col items-center border-y border-white/10 py-3">
              <span className="font-mono-num text-[38px] font-bold text-white leading-none">
                {hud.score.toLocaleString('en-US')}
              </span>
              <span className="mt-1 text-[11px] text-cyan-300/90 font-mono-num">
                Best {Math.max(hud.highScore, hud.score).toLocaleString('en-US')}
              </span>
            </div>

            <div className="grid w-full grid-cols-3 gap-2 text-center">
              <div>
                <div className="font-mono-num text-[18px] font-bold text-cyan-300">
                  {hud.accuracy.toFixed(1)}%
                </div>
                <div className="text-[10px] text-indigo-200/70">Accuracy</div>
              </div>
              <div>
                <div className="font-mono-num text-[18px] font-bold text-fuchsia-300">
                  {hud.maxCombo}
                </div>
                <div className="text-[10px] text-indigo-200/70">Max Combo</div>
              </div>
              <div>
                <div className="font-mono-num text-[18px] font-bold text-white">
                  {hud.notesHit}/{hud.totalNotes}
                </div>
                <div className="text-[10px] text-indigo-200/70">Notes Hit</div>
              </div>
            </div>

            <div className="flex w-full items-center justify-center gap-3 text-[11px] font-mono-num text-indigo-100/80">
              <span className="text-[#00f0ff]">P {hud.perfectCount}</span>
              <span className="text-[#d8b4fe]">Gr {hud.greatCount}</span>
              <span className="text-[#fcd34d]">G {hud.goodCount}</span>
              <span className="text-[#fb7185]">M {hud.missCount}</span>
            </div>

            <div className="flex w-full gap-2">
              <button
                type="button"
                onClick={onReplay}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 font-display text-[13px] font-bold tracking-[0.1em] text-[#050611]"
                style={{
                  background: 'linear-gradient(90deg, #00e5ff 0%, #c084fc 52%, #ff2a9d 100%)',
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Replay</span>
              </button>
              <button
                type="button"
                onClick={onExportClick}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3.5 py-2.5 text-[12px] font-medium text-white hover:bg-white/15"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive 4-lane keycap pads pinned cleanly inside the bottom of the 9:16 stage */}
      {!cleanView && mode === 'play' && hasStartedOnce && !hud.isFinished && (
        <div className="pointer-events-auto relative z-20 mb-2.5 grid grid-cols-4 gap-2 px-3">
          {LANE_CONFIGS.map((lane) => {
            const pressed = lanePressed[lane.index];
            return (
              <button
                key={lane.index}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  onLaneDown(lane.index);
                }}
                onPointerUp={() => onLaneUp(lane.index)}
                onPointerLeave={() => onLaneUp(lane.index)}
                onPointerCancel={() => onLaneUp(lane.index)}
                className="flex h-12 items-center justify-center rounded-xl border font-display text-[16px] font-bold transition-transform duration-75 touch-none select-none"
                style={{
                  borderColor: pressed ? '#ffffff' : `${lane.color}bb`,
                  background: pressed ? `${lane.color}88` : 'rgba(6,8,20,0.78)',
                  boxShadow: pressed
                    ? `0 0 20px ${lane.color}`
                    : `inset 0 0 12px ${lane.color}30`,
                  color: '#ffffff',
                  transform: pressed ? 'scale(0.94)' : 'scale(1)',
                }}
              >
                {lane.keyLabel}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
