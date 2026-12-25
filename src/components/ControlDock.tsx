import {
  Play,
  Pause,
  RotateCcw,
  Upload,
  ChevronDown,
  ChevronUp,
  Video,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChartDensity, PlayMode, VisualStyle } from '../types/rhythm';

interface ControlDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  isPlaying: boolean;
  isLoaded: boolean;
  isAnalyzing: boolean;
  isRecording: boolean;
  mode: PlayMode;
  visualStyle: VisualStyle;
  density: ChartDensity;
  speedMultiplier: number;
  volume: number;
  currentTime: number;
  duration: number;
  waveform: number[];
  trackName: string;
  onPlayPause: () => void;
  onRestart: () => void;
  onSeek: (time: number) => void;
  onUploadClick: () => void;
  onModeChange: (m: PlayMode) => void;
  onStyleChange: (s: VisualStyle) => void;
  onDensityChange: (d: ChartDensity) => void;
  onSpeedChange: (v: number) => void;
  onVolumeChange: (v: number) => void;
  onExportToggle: () => void;
}

export function ControlDock({
  collapsed,
  onToggleCollapse,
  isPlaying,
  isLoaded,
  isAnalyzing,
  isRecording,
  mode,
  visualStyle,
  density,
  speedMultiplier,
  volume,
  currentTime,
  duration,
  waveform,
  trackName,
  onPlayPause,
  onRestart,
  onSeek,
  onUploadClick,
  onModeChange,
  onStyleChange,
  onDensityChange,
  onSpeedChange,
  onVolumeChange,
  onExportToggle,
}: ControlDockProps) {
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  return (
    <div className="pointer-events-auto relative z-30 flex w-full shrink-0 flex-col items-center px-2 pb-2">
      {/* Collapse / Expand toggle tab */}
      <button
        type="button"
        onClick={onToggleCollapse}
        className="mb-1 flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-100/90 transition-colors hover:text-white"
        style={{ background: 'rgba(8, 10, 26, 0.92)' }}
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" />
            <span>Show Controls</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" />
            <span>Hide Controls</span>
          </>
        )}
      </button>

      {/* Main horizontal dock sitting cleanly BELOW the 9:16 stage so it never overlaps the lanes */}
      {!collapsed && (
        <div
          className="w-[min(920px,98vw)] overflow-hidden rounded-2xl border border-white/12"
          style={{
            background: 'rgba(7, 9, 24, 0.94)',
            boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6)',
          }}
        >
          <div className="flex flex-col gap-2 px-3.5 py-2.5">
            {/* Interactive Waveform Scrubber */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="Audio timeline"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(currentTime)}
              onClick={(e) => {
                if (!duration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                onSeek(ratio * duration);
              }}
              className="flex h-6 w-full cursor-pointer items-end gap-[2px] rounded-md px-1"
              style={{ background: 'rgba(255,255,255,0.03)' }}
            >
              {(waveform.length > 0 ? waveform : new Array(64).fill(0.18)).map((amp, i, arr) => {
                const frac = i / Math.max(1, arr.length - 1);
                const passed = frac <= progress;
                return (
                  <div
                    key={i}
                    className="flex-1 rounded-t-sm transition-colors duration-75"
                    style={{
                      height: `${Math.max(14, Math.min(100, amp * 100))}%`,
                      background: passed
                        ? 'linear-gradient(180deg, #00e5ff 0%, #a855f7 100%)'
                        : 'rgba(148,163,255,0.22)',
                    }}
                  />
                );
              })}
            </div>

            {/* Primary Controls Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Left: Transport + Upload */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onPlayPause}
                  disabled={!isLoaded || isAnalyzing}
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-[#050611] transition-transform hover:scale-105 active:scale-95 disabled:opacity-45"
                  style={{
                    background: 'linear-gradient(135deg, #00e5ff 0%, #ff2a9d 100%)',
                  }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={onRestart}
                  disabled={!isLoaded}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/5 text-indigo-100 hover:bg-white/10 disabled:opacity-40"
                  aria-label="Restart track"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={onUploadClick}
                  className="flex h-9 items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-400/10 px-2.5 text-[12px] font-semibold text-cyan-200 hover:bg-cyan-400/20 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Audio</span>
                </button>

                <div className="hidden sm:flex max-w-[125px] flex-col leading-tight pl-1">
                  <span className="truncate text-[11px] font-medium text-white/90" title={trackName}>
                    {trackName || 'No track'}
                  </span>
                  <span className="text-[10px] text-indigo-200/60">
                    {isAnalyzing ? 'Analyzing…' : mode === 'auto' ? 'Auto-play sync' : 'D F J K keys'}
                  </span>
                </div>
              </div>

              {/* Center: Mode, Environment Style & Density */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg bg-white/5 p-0.5 border border-white/10">
                  {(['play', 'auto'] as PlayMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onModeChange(m)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        mode === m ? 'bg-cyan-400 text-[#050611]' : 'text-indigo-200/75 hover:text-white'
                      }`}
                    >
                      {m === 'play' ? 'Play' : 'Showcase'}
                    </button>
                  ))}
                </div>

                <div className="flex items-center rounded-lg bg-white/5 p-0.5 border border-white/10">
                  {(
                    [
                      ['cyber', 'Arena'],
                      ['tunnel', 'Tunnel'],
                      ['nebula', 'Cosmic'],
                    ] as [VisualStyle, string][]
                  ).map(([s, label]) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => onStyleChange(s)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        visualStyle === s
                          ? 'bg-fuchsia-500 text-white'
                          : 'text-indigo-200/75 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="hidden md:flex items-center rounded-lg bg-white/5 p-0.5 border border-white/10">
                  {(
                    [
                      ['relaxed', 'Easy'],
                      ['standard', 'Normal'],
                      ['intense', 'Pro'],
                    ] as [ChartDensity, string][]
                  ).map(([d, label]) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onDensityChange(d)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        density === d
                          ? 'bg-violet-500 text-white'
                          : 'text-indigo-200/75 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Right: Speed, Volume & 9:16 Export */}
              <div className="flex items-center gap-2.5">
                <div className="hidden lg:flex items-center gap-1.5">
                  <span className="text-[10px] text-indigo-200/70 whitespace-nowrap">Speed</span>
                  <input
                    type="range"
                    min={0.75}
                    max={1.45}
                    step={0.05}
                    value={speedMultiplier}
                    onChange={(e) => onSpeedChange(parseFloat(e.target.value))}
                    className="bz-slider w-16"
                  />
                  <span className="font-mono-num text-[11px] text-cyan-300 w-8">
                    {speedMultiplier.toFixed(1)}x
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onVolumeChange(volume > 0 ? 0 : 0.9)}
                    className="text-indigo-200 hover:text-white"
                    aria-label="Toggle mute"
                  >
                    {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                    className="bz-slider w-14"
                  />
                </div>

                <button
                  type="button"
                  onClick={onExportToggle}
                  disabled={!isLoaded || isAnalyzing}
                  className={`flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-[12px] font-semibold transition-colors whitespace-nowrap disabled:opacity-45 ${
                    isRecording
                      ? 'bg-rose-600 text-white hover:bg-rose-500'
                      : 'border border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200 hover:bg-fuchsia-500/25'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>Stop</span>
                    </>
                  ) : (
                    <>
                      <Video className="h-3.5 w-3.5" />
                      <span>Export 9:16</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
