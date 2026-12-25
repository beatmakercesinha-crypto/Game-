import { useCallback, useEffect, useRef, useState } from 'react';
import {
  analyzeAudioBuffer,
  decodeAudioFromFile,
  decodeAudioFromUrl,
} from './audio/audioAnalyzer';
import { LiveAudioEngine } from './audio/liveAudioEngine';
import { BeatZoneScene } from './engine/BeatZoneScene';
import { VerticalVideoExporter } from './engine/videoExporter';
import { GameHud } from './components/GameHud';
import { ControlDock } from './components/ControlDock';
import {
  LANE_CONFIGS,
  type AudioAnalysisResult,
  type ChartDensity,
  type FloatingFeedback,
  type HudSnapshot,
  type JudgmentType,
  type LaneIndex,
  type PlayMode,
  type VisualStyle,
} from './types/rhythm';

const DEFAULT_AUDIO_URL = '/assets/aistudio/ela_joga_video_estilo_referencia_a01b75b6.mp4';
const DEFAULT_TRACK_NAME = 'Ela Joga — Reference Track';

const INITIAL_HUD: HudSnapshot = {
  score: 0,
  combo: 0,
  maxCombo: 0,
  multiplier: 1,
  accuracy: 100,
  perfectCount: 0,
  greatCount: 0,
  goodCount: 0,
  missCount: 0,
  notesHit: 0,
  totalNotes: 0,
  currentTime: 0,
  duration: 0,
  bpm: 0,
  section: 'intro',
  lastJudgment: null,
  lastJudgmentId: 0,
  lastJudgmentLane: null,
  lastPointsDelta: 0,
  scorePulseId: 0,
  multiplierLevelUpId: 0,
  floatingFeedbacks: [],
  dropBannerText: null,
  dropBannerId: 0,
  progress: 0,
  highScore: 0,
  isFinished: false,
};

const STORAGE_KEY_PREFIX = 'beatzone_hs_';

function loadHighScore(trackName: string, density: ChartDensity): number {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${trackName}_${density}`);
    return raw ? parseInt(raw, 10) || 0 : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(trackName: string, density: ChartDensity, score: number): void {
  try {
    const prev = loadHighScore(trackName, density);
    if (score > prev) {
      window.localStorage.setItem(`${STORAGE_KEY_PREFIX}${trackName}_${density}`, String(score));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function calcMultiplier(combo: number): number {
  if (combo >= 50) return 8;
  if (combo >= 30) return 4;
  if (combo >= 15) return 3;
  if (combo >= 5) return 2;
  return 1;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sceneRef = useRef<BeatZoneScene | null>(null);
  const audioRef = useRef<LiveAudioEngine | null>(null);
  const exporterRef = useRef<VerticalVideoExporter | null>(null);

  const cachedBufferRef = useRef<AudioBuffer | null>(null);
  const analysisRef = useRef<AudioAnalysisResult | null>(null);
  const hudRef = useRef<HudSnapshot>({ ...INITIAL_HUD });

  const lanePressedRef = useRef<[boolean, boolean, boolean, boolean]>([false, false, false, false]);
  const modeRef = useRef<PlayMode>('play');
  const densityRef = useRef<ChartDensity>('standard');
  const speedRef = useRef<number>(1.0);
  const isPlayingRef = useRef<boolean>(false);

  // Event cursors for kick/snare/hi-hat/drop triggers
  const kickIdxRef = useRef<number>(0);
  const snareIdxRef = useRef<number>(0);
  const hihatIdxRef = useRef<number>(0);
  const dropIdxRef = useRef<number>(0);
  const lastHudEmitRef = useRef<number>(0);
  const feedbackSeqRef = useRef<number>(1);

  // React UI state
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [trackName, setTrackName] = useState<string>(DEFAULT_TRACK_NAME);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasStartedOnce, setHasStartedOnce] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [mode, setMode] = useState<PlayMode>('play');
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('cyber');
  const [density, setDensity] = useState<ChartDensity>('standard');
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1.0);
  const [volume, setVolume] = useState<number>(0.9);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [lanePressedUi, setLanePressedUi] = useState<[boolean, boolean, boolean, boolean]>([
    false,
    false,
    false,
    false,
  ]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Keep refs synced with state
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    densityRef.current = density;
  }, [density]);
  useEffect(() => {
    speedRef.current = speedMultiplier;
  }, [speedMultiplier]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const resetChartRuntime = useCallback((analysis: AudioAnalysisResult | null) => {
    if (analysis) {
      for (let i = 0; i < analysis.notes.length; i++) {
        const n = analysis.notes[i];
        n.hit = false;
        n.missed = false;
        n.holding = false;
        n.holdCompleted = false;
        n.holdProgress = 0;
      }
    }
    kickIdxRef.current = 0;
    snareIdxRef.current = 0;
    hihatIdxRef.current = 0;
    dropIdxRef.current = 0;

    const fresh: HudSnapshot = {
      ...INITIAL_HUD,
      floatingFeedbacks: [],
      totalNotes: analysis?.notes.length || 0,
      duration: analysis?.duration || 0,
      bpm: analysis?.bpm || 0,
      highScore: analysis ? loadHighScore(analysis.trackName, densityRef.current) : 0,
      section: analysis?.sections[0]?.type || 'intro',
    };
    hudRef.current = fresh;
    setHud(fresh);
  }, []);

  const syncEventCursorsToTime = useCallback((time: number) => {
    const a = analysisRef.current;
    if (!a) return;
    kickIdxRef.current = a.kickTimes.findIndex((t) => t >= time);
    if (kickIdxRef.current < 0) kickIdxRef.current = a.kickTimes.length;
    snareIdxRef.current = a.snareTimes.findIndex((t) => t >= time);
    if (snareIdxRef.current < 0) snareIdxRef.current = a.snareTimes.length;
    hihatIdxRef.current = a.hihatTimes.findIndex((t) => t >= time);
    if (hihatIdxRef.current < 0) hihatIdxRef.current = a.hihatTimes.length;
    dropIdxRef.current = a.dropTimes.findIndex((t) => t >= time);
    if (dropIdxRef.current < 0) dropIdxRef.current = a.dropTimes.length;

    for (let i = 0; i < a.notes.length; i++) {
      const n = a.notes[i];
      if (n.time + n.duration < time - 0.15) {
        n.hit = true;
        n.missed = false;
        n.holding = false;
        n.holdCompleted = n.duration > 0;
      } else {
        n.hit = false;
        n.missed = false;
        n.holding = false;
        n.holdCompleted = false;
      }
    }
  }, []);

  const applyJudgment = useCallback(
    (judgment: JudgmentType, lane: LaneIndex | null, isDrop = false) => {
      const h = hudRef.current;
      const prevMult = h.multiplier;
      let earnedPoints = 0;

      if (judgment === 'MISS') {
        h.combo = 0;
        h.missCount += 1;
      } else {
        h.combo += 1;
        if (h.combo > h.maxCombo) h.maxCombo = h.combo;
        h.notesHit += 1;
        const mult = calcMultiplier(h.combo);
        const pts = judgment === 'PERFECT' ? 1000 : judgment === 'GREAT' ? 650 : 350;
        earnedPoints = pts * mult + (isDrop ? 250 : 0);
        h.score += earnedPoints;
        h.lastPointsDelta = earnedPoints;
        h.scorePulseId += 1;
        if (judgment === 'PERFECT') h.perfectCount += 1;
        else if (judgment === 'GREAT') h.greatCount += 1;
        else h.goodCount += 1;
      }

      const nextMult = calcMultiplier(h.combo);
      h.multiplier = nextMult;
      if (nextMult > prevMult) {
        h.multiplierLevelUpId += 1;
      }

      const judged = h.perfectCount + h.greatCount + h.goodCount + h.missCount;
      if (judged > 0) {
        const weighted = h.perfectCount * 1.0 + h.greatCount * 0.72 + h.goodCount * 0.42;
        h.accuracy = (weighted / judged) * 100;
      }
      h.lastJudgment = judgment;
      h.lastJudgmentId += 1;
      h.lastJudgmentLane = lane;

      // Push per-lane floating feedback label
      const nowMs = performance.now();
      const targetLane: LaneIndex = lane ?? 1;
      const fb: FloatingFeedback = {
        id: feedbackSeqRef.current++,
        judgment,
        lane: targetLane,
        points: earnedPoints,
        isDrop,
        createdAt: nowMs,
      };
      const kept = h.floatingFeedbacks.filter((item) => nowMs - item.createdAt < 620);
      kept.push(fb);
      h.floatingFeedbacks = kept.slice(-6);
    },
    []
  );

  // Load default bundled user reference audio track on boot
  const loadAudioSource = useCallback(
    async (source: { url?: string; file?: File; name: string }) => {
      setIsAnalyzing(true);
      setErrorMessage(null);
      setIsPlaying(false);
      isPlayingRef.current = false;
      setHasStartedOnce(false);
      audioRef.current?.stop();

      try {
        let buffer: AudioBuffer;
        let playUrl: string;
        let ownsUrl = false;

        if (source.file) {
          buffer = await decodeAudioFromFile(source.file);
          playUrl = URL.createObjectURL(source.file);
          ownsUrl = true;
        } else if (source.url) {
          buffer = await decodeAudioFromUrl(source.url);
          playUrl = source.url;
        } else {
          throw new Error('No audio source provided');
        }

        cachedBufferRef.current = buffer;
        const analysis = await analyzeAudioBuffer(buffer, source.name, densityRef.current);
        analysisRef.current = analysis;
        audioRef.current?.loadUrl(playUrl, ownsUrl);
        setTrackName(source.name);
        resetChartRuntime(analysis);
        setIsLoaded(true);
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? `Could not decode audio (${err.message}). Try uploading an MP3 or WAV.`
            : 'Could not decode this audio file. Try uploading an MP3 or WAV.'
        );
      } finally {
        setIsAnalyzing(false);
      }
    },
    [resetChartRuntime]
  );

  // Mount Three.js scene + Audio engine + Exporter once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const audioEngine = new LiveAudioEngine();
    audioRef.current = audioEngine;
    exporterRef.current = new VerticalVideoExporter();

    audioEngine.setOnEnded(() => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      const a = analysisRef.current;
      const h = hudRef.current;
      h.isFinished = true;
      h.progress = 1;
      if (a) {
        saveHighScore(a.trackName, densityRef.current, h.score);
        h.highScore = Math.max(h.highScore, h.score);
      }
      setHud({ ...h });
      if (exporterRef.current?.isRecording()) {
        exporterRef.current.stop();
      }
    });

    const bzScene = new BeatZoneScene(mount, {
      onTick: (dt, elapsed) => {
        const analysis = analysisRef.current;
        const frame = audioEngine.sampleFrame(analysis, dt);
        const playing = audioEngine.isPlaying();
        const t = frame.time;
        const nowMs = performance.now();

        if (analysis && playing) {
          const h = hudRef.current;
          h.currentTime = t;
          h.duration = analysis.duration;
          h.progress = analysis.duration > 0 ? Math.min(1, t / analysis.duration) : 0;
          h.section = frame.section;

          // Bass / kick camera shake trigger
          while (
            kickIdxRef.current < analysis.kickTimes.length &&
            analysis.kickTimes[kickIdxRef.current] <= t
          ) {
            if (t - analysis.kickTimes[kickIdxRef.current] < 0.12) {
              bzScene.triggerBassShake(h.section === 'drop' ? 0.95 : 0.62);
            }
            kickIdxRef.current++;
          }

          // Snare flash + micro shake trigger
          while (
            snareIdxRef.current < analysis.snareTimes.length &&
            analysis.snareTimes[snareIdxRef.current] <= t
          ) {
            if (t - analysis.snareTimes[snareIdxRef.current] < 0.12) {
              bzScene.triggerSnareFlash();
            }
            snareIdxRef.current++;
          }

          // Hi-hat edge sparkle trigger
          while (
            hihatIdxRef.current < analysis.hihatTimes.length &&
            analysis.hihatTimes[hihatIdxRef.current] <= t
          ) {
            if (t - analysis.hihatTimes[hihatIdxRef.current] < 0.1) {
              bzScene.triggerHihatSpark();
            }
            hihatIdxRef.current++;
          }

          // Musical drop wave & banner trigger
          while (
            dropIdxRef.current < analysis.dropTimes.length &&
            analysis.dropTimes[dropIdxRef.current] <= t
          ) {
            if (t - analysis.dropTimes[dropIdxRef.current] < 0.35) {
              bzScene.triggerDropWave();
              h.dropBannerText = 'DROP';
              h.dropBannerId += 1;
            }
            dropIdxRef.current++;
          }

          // Note judgment & hold simulation
          if (modeRef.current === 'auto') {
            for (let i = 0; i < analysis.notes.length; i++) {
              const n = analysis.notes[i];
              if (n.holdCompleted) continue;

              if (!n.hit && t >= n.time - 0.014) {
                n.hit = true;
                n.holding = n.duration > 0;
                bzScene.triggerHitBurst(n.lane, 0.78 + n.intensity * 0.45, n.isDrop);
                applyJudgment('PERFECT', n.lane, n.isDrop);
              } else if (n.holding && n.duration > 0) {
                h.score += Math.round(dt * 420 * h.multiplier);
                if (t >= n.time + n.duration) {
                  n.holding = false;
                  n.holdCompleted = true;
                  bzScene.triggerHitBurst(n.lane, 0.9, n.isDrop);
                }
              }
            }
          } else {
            // Interactive Play mode: track holds & fair miss window
            for (let i = 0; i < analysis.notes.length; i++) {
              const n = analysis.notes[i];
              if (n.missed || n.holdCompleted) continue;
              if (!n.hit && t > n.time + 0.19) {
                n.missed = true;
                applyJudgment('MISS', n.lane, false);
              } else if (n.holding && n.duration > 0) {
                if (lanePressedRef.current[n.lane]) {
                  h.score += Math.round(dt * 420 * h.multiplier);
                  if (t >= n.time + n.duration) {
                    n.holding = false;
                    n.holdCompleted = true;
                    bzScene.triggerHitBurst(n.lane, 0.95, n.isDrop);
                  }
                } else {
                  n.holding = false;
                  n.holdCompleted = true;
                }
              }
            }
          }

          // Prune expired floating judgments cleanly
          if (
            h.floatingFeedbacks.length > 0 &&
            nowMs - h.floatingFeedbacks[0].createdAt > 620
          ) {
            h.floatingFeedbacks = h.floatingFeedbacks.filter(
              (item) => nowMs - item.createdAt <= 620
            );
          }

          // Throttle React HUD re-renders (~24Hz) while 3D stays 60fps
          if (elapsed - lastHudEmitRef.current > 0.04) {
            lastHudEmitRef.current = elapsed;
            setHud({ ...h, floatingFeedbacks: [...h.floatingFeedbacks] });
          }
        }

        return {
          audio: frame,
          analysis,
          speedMultiplier: speedRef.current,
          lanePressed: lanePressedRef.current,
          isPlaying: playing,
        };
      },
    });
    sceneRef.current = bzScene;

    // Auto-load the user's attached reference track audio
    void loadAudioSource({ url: DEFAULT_AUDIO_URL, name: DEFAULT_TRACK_NAME });

    return () => {
      exporterRef.current?.stop();
      bzScene.dispose();
      audioEngine.dispose();
      sceneRef.current = null;
      audioRef.current = null;
    };
  }, [applyJudgment, loadAudioSource]);

  // Interactive lane strike handler (Play mode)
  const triggerLaneStrike = useCallback(
    (lane: LaneIndex) => {
      lanePressedRef.current[lane] = true;
      setLanePressedUi([...lanePressedRef.current] as [boolean, boolean, boolean, boolean]);

      const analysis = analysisRef.current;
      const audio = audioRef.current;
      const scene = sceneRef.current;
      if (!analysis || !audio || !scene || modeRef.current !== 'play' || !audio.isPlaying()) return;

      const t = audio.getCurrentTime();
      let bestIdx = -1;
      let bestDiff = 0.2;

      for (let i = 0; i < analysis.notes.length; i++) {
        const n = analysis.notes[i];
        if (n.lane !== lane || n.hit || n.missed) continue;
        const diff = Math.abs(n.time - t);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const n = analysis.notes[bestIdx];
        n.hit = true;
        n.holding = n.duration > 0;
        const judgment: JudgmentType =
          bestDiff <= 0.075 ? 'PERFECT' : bestDiff <= 0.135 ? 'GREAT' : 'GOOD';
        scene.triggerHitBurst(lane, judgment === 'PERFECT' ? 1.2 : 0.9, n.isDrop);
        applyJudgment(judgment, lane, n.isDrop);
        setHud({ ...hudRef.current, floatingFeedbacks: [...hudRef.current.floatingFeedbacks] });
      }
    },
    [applyJudgment]
  );

  const releaseLane = useCallback((lane: LaneIndex) => {
    lanePressedRef.current[lane] = false;
    setLanePressedUi([...lanePressedRef.current] as [boolean, boolean, boolean, boolean]);
  }, []);

  const startWithMode = useCallback(
    async (targetMode: PlayMode) => {
      const audio = audioRef.current;
      if (!audio || !isLoaded || isAnalyzing) return;

      setMode(targetMode);
      modeRef.current = targetMode;

      if (hudRef.current.isFinished) {
        resetChartRuntime(analysisRef.current);
        audio.seek(0);
      }

      try {
        await audio.play();
        setHasStartedOnce(true);
        setIsPlaying(true);
        isPlayingRef.current = true;
      } catch {
        setErrorMessage('Click Start again to allow audio playback.');
      }
    },
    [isAnalyzing, isLoaded, resetChartRuntime]
  );

  const handlePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !isLoaded || isAnalyzing) return;

    if (hudRef.current.isFinished) {
      resetChartRuntime(analysisRef.current);
      audio.seek(0);
    }

    if (audio.isPlaying()) {
      audio.pause();
      setIsPlaying(false);
      isPlayingRef.current = false;
    } else {
      try {
        await audio.play();
        setHasStartedOnce(true);
        setIsPlaying(true);
        isPlayingRef.current = true;
      } catch {
        setErrorMessage('Click Play again to start audio playback.');
      }
    }
  }, [isAnalyzing, isLoaded, resetChartRuntime]);

  const handleRestart = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !isLoaded) return;
    resetChartRuntime(analysisRef.current);
    audio.seek(0);
    try {
      await audio.play();
      setHasStartedOnce(true);
      setIsPlaying(true);
      isPlayingRef.current = true;
    } catch {
      setIsPlaying(false);
    }
  }, [isLoaded, resetChartRuntime]);

  const handleSeek = useCallback(
    (time: number) => {
      const audio = audioRef.current;
      if (!audio || !analysisRef.current) return;
      audio.seek(time);
      syncEventCursorsToTime(time);
      hudRef.current.currentTime = time;
      hudRef.current.progress = time / Math.max(0.1, analysisRef.current.duration);
      hudRef.current.isFinished = false;
      hudRef.current.floatingFeedbacks = [];
      setHud({ ...hudRef.current, floatingFeedbacks: [] });
    },
    [syncEventCursorsToTime]
  );

  const handleDensityChange = useCallback(
    async (next: ChartDensity) => {
      setDensity(next);
      densityRef.current = next;
      const buf = cachedBufferRef.current;
      if (!buf) return;
      setIsAnalyzing(true);
      const t = audioRef.current?.getCurrentTime() || 0;
      const analysis = await analyzeAudioBuffer(buf, trackName, next);
      analysisRef.current = analysis;
      resetChartRuntime(analysis);
      syncEventCursorsToTime(t);
      setIsAnalyzing(false);
    },
    [resetChartRuntime, syncEventCursorsToTime, trackName]
  );

  const handleStyleChange = useCallback((style: VisualStyle) => {
    setVisualStyle(style);
    sceneRef.current?.setVisualStyle(style);
  }, []);

  const handleVolumeChange = useCallback((v: number) => {
    setVolume(v);
    audioRef.current?.setVolume(v);
  }, []);

  const handleExportToggle = useCallback(async () => {
    const exporter = exporterRef.current;
    const scene = sceneRef.current;
    const audio = audioRef.current;
    const analysis = analysisRef.current;
    if (!exporter || !scene || !audio || !analysis) return;

    if (exporter.isRecording()) {
      exporter.stop();
      setIsRecording(false);
      return;
    }

    setExportNotice(null);
    resetChartRuntime(analysis);
    audio.seek(0);
    setHasStartedOnce(true);
    setMode('auto');
    modeRef.current = 'auto';

    try {
      await audio.play();
      setIsPlaying(true);
      isPlayingRef.current = true;
    } catch {
      setErrorMessage('Could not start audio playback for export.');
      return;
    }

    const audioTrack = audio.getRecordingAudioTrack();
    setIsRecording(true);
    exporter.start(
      scene.canvas,
      audioTrack,
      () => hudRef.current,
      trackName,
      (blob, filename) => {
        setIsRecording(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        setExportNotice(`Exported ${filename}`);
        setTimeout(() => setExportNotice(null), 5000);
      },
      (msg) => {
        setIsRecording(false);
        setErrorMessage(msg);
      }
    );
  }, [resetChartRuntime, trackName]);

  // Keyboard bindings (D/F/J/K, A/S/K/L, 1/2/3/4, Arrow keys, Space, R, H)
  useEffect(() => {
    const extraKeyMap: Record<string, LaneIndex> = {
      ArrowLeft: 0,
      ArrowDown: 1,
      ArrowUp: 2,
      ArrowRight: 3,
      KeyA: 0,
      KeyS: 1,
      KeyL: 3,
      Digit1: 0,
      Digit2: 1,
      Digit3: 2,
      Digit4: 3,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space') {
        e.preventDefault();
        void handlePlayPause();
        return;
      }
      if (e.code === 'KeyR') {
        void handleRestart();
        return;
      }
      if (e.code === 'KeyH') {
        setDockCollapsed((prev) => !prev);
        return;
      }
      const laneCfg = LANE_CONFIGS.find((l) => l.keyCode === e.code);
      if (laneCfg) {
        triggerLaneStrike(laneCfg.index);
        return;
      }
      if (e.code in extraKeyMap) {
        triggerLaneStrike(extraKeyMap[e.code]);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const laneCfg = LANE_CONFIGS.find((l) => l.keyCode === e.code);
      if (laneCfg) {
        releaseLane(laneCfg.index);
        return;
      }
      if (e.code in extraKeyMap) {
        releaseLane(extraKeyMap[e.code]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handlePlayPause, handleRestart, releaseLane, triggerLaneStrike]);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    void loadAudioSource({ file, name: file.name.replace(/\.[^.]+$/, '') });
  };

  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-between overflow-hidden bg-[#04050e]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        handleFilePick(file);
      }}
    >
      {/* Hidden file uploader supporting audio & MP4 video */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,video/mp4,video/webm"
        className="hidden"
        onChange={(e) => {
          handleFilePick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Ambient subtle studio backdrop glow behind the 9:16 vertical stage */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(124, 58, 237, 0.16), rgba(4, 5, 14, 0.98) 62%)',
        }}
      />

      {/* Upper Viewport Area: houses the 9:16 vertical stage with zero dock overlap */}
      <div className="relative z-10 flex min-h-0 w-full flex-1 items-center justify-center p-1.5 sm:p-2">
        <div
          className="relative h-full max-h-full max-w-full overflow-hidden rounded-lg bg-[#04050e] shadow-[0_0_90px_rgba(0,0,0,0.9)]"
          style={{
            aspectRatio: '9 / 16',
            borderLeft: '1px solid rgba(255,255,255,0.08)',
            borderRight: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          {/* Dedicated Three.js WebGL Mount */}
          <div ref={mountRef} className="absolute inset-0 h-full w-full" />

          {/* Semantic 2D Game HUD inside the 9:16 stage */}
          <GameHud
            hud={hud}
            mode={mode}
            isPlaying={isPlaying}
            isLoaded={isLoaded}
            isAnalyzing={isAnalyzing}
            hasStartedOnce={hasStartedOnce}
            trackName={trackName}
            lanePressed={lanePressedUi}
            cleanView={dockCollapsed && isRecording}
            onStartPlay={() => void startWithMode('play')}
            onStartShowcase={() => void startWithMode('auto')}
            onReplay={() => void handleRestart()}
            onUploadClick={() => fileInputRef.current?.click()}
            onExportClick={() => void handleExportToggle()}
            onLaneDown={triggerLaneStrike}
            onLaneUp={releaseLane}
            errorMessage={errorMessage}
          />

          {/* Drag-and-Drop Overlay */}
          {isDraggingFile && (
            <div
              className="absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-cyan-400"
              style={{ background: 'rgba(6, 10, 28, 0.85)' }}
            >
              <span className="font-display text-lg font-bold tracking-wider text-cyan-200">
                Drop audio or MP4 file
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Transient export confirmation toast */}
      {exportNotice && (
        <div
          className="fixed top-4 left-1/2 z-40 -translate-x-1/2 rounded-xl border border-cyan-400/40 px-4 py-2 text-[12px] font-medium text-cyan-200"
          style={{ background: 'rgba(6, 10, 26, 0.92)' }}
        >
          {exportNotice}
        </div>
      )}

      {/* Collapsible Bottom Studio Control Dock — positioned cleanly below the 9:16 stage */}
      <ControlDock
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((p) => !p)}
        isPlaying={isPlaying}
        isLoaded={isLoaded}
        isAnalyzing={isAnalyzing}
        isRecording={isRecording}
        mode={mode}
        visualStyle={visualStyle}
        density={density}
        speedMultiplier={speedMultiplier}
        volume={volume}
        currentTime={hud.currentTime}
        duration={hud.duration}
        waveform={analysisRef.current?.waveform || []}
        trackName={trackName}
        onPlayPause={() => void handlePlayPause()}
        onRestart={() => void handleRestart()}
        onSeek={handleSeek}
        onUploadClick={() => fileInputRef.current?.click()}
        onModeChange={setMode}
        onStyleChange={handleStyleChange}
        onDensityChange={(d) => void handleDensityChange(d)}
        onSpeedChange={setSpeedMultiplier}
        onVolumeChange={handleVolumeChange}
        onExportToggle={() => void handleExportToggle()}
      />
    </div>
  );
}
