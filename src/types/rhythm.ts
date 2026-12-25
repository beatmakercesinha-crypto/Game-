export type LaneIndex = 0 | 1 | 2 | 3;

export type NoteSource = 'kick' | 'bass' | 'snare' | 'hihat' | 'melody' | 'drop';

export type ChartDensity = 'standard' | 'intense' | 'relaxed';

export type PlayMode = 'auto' | 'play';

export type VisualStyle = 'cyber' | 'tunnel' | 'nebula';

export type SectionType = 'intro' | 'groove' | 'build' | 'drop' | 'break' | 'outro';

export type JudgmentType = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';

export interface RhythmNote {
  id: number;
  lane: LaneIndex;
  /** Arrival timestamp at hit zone in seconds */
  time: number;
  /** Sustain duration in seconds (0 = tap note) */
  duration: number;
  /** Musical element that triggered this note */
  source: NoteSource;
  /** Normalized strength 0..1 */
  intensity: number;
  /** True when simultaneous chord partner exists */
  isChord: boolean;
  /** True when note lands inside a high-energy drop */
  isDrop: boolean;
  /** Runtime mutable state */
  hit?: boolean;
  missed?: boolean;
  holding?: boolean;
  holdCompleted?: boolean;
  holdProgress?: number;
}

export interface SongSection {
  start: number;
  end: number;
  type: SectionType;
  energy: number;
}

export interface BeatMarker {
  time: number;
  isDownbeat: boolean;
}

export interface AudioAnalysisResult {
  trackName: string;
  duration: number;
  bpm: number;
  beatOffset: number;
  beatPeriod: number;
  notes: RhythmNote[];
  beats: BeatMarker[];
  sections: SongSection[];
  kickTimes: number[];
  snareTimes: number[];
  hihatTimes: number[];
  dropTimes: number[];
  /** Coarse normalized RMS curve (0..1) for scrubber waveform */
  waveform: number[];
  peakEnergy: number;
  sampleRate: number;
}

export interface LiveAudioFrame {
  time: number;
  duration: number;
  /** 0..1 instantaneous envelopes */
  kick: number;
  bass: number;
  snare: number;
  hihat: number;
  energy: number;
  /** 32 normalized FFT frequency bins for side equalizer towers */
  bins: Float32Array;
  /** Current musical section type */
  section: SectionType;
  /** 0..1 smooth drop intensity multiplier */
  dropIntensity: number;
  /** 0..1 beat phase (0 right on the beat, 1 just before next) */
  beatPhase: number;
}

export interface LaneConfig {
  index: LaneIndex;
  name: string;
  keyLabel: string;
  keyCode: string;
  color: string;
  hex: number;
  glowHex: number;
  emissiveHex: number;
}

export const LANE_CONFIGS: readonly LaneConfig[] = [
  {
    index: 0,
    name: 'Bass / Kick',
    keyLabel: 'D',
    keyCode: 'KeyD',
    color: '#00e5ff',
    hex: 0x00e5ff,
    glowHex: 0x67f3ff,
    emissiveHex: 0x00b8e6,
  },
  {
    index: 1,
    name: '808 / Synth',
    keyLabel: 'F',
    keyCode: 'KeyF',
    color: '#a855f7',
    hex: 0xa855f7,
    glowHex: 0xd8b4fe,
    emissiveHex: 0x7c3aed,
  },
  {
    index: 2,
    name: 'Snare / Vocal',
    keyLabel: 'J',
    keyCode: 'KeyJ',
    color: '#ff2a9d',
    hex: 0xff2a9d,
    glowHex: 0xff80c8,
    emissiveHex: 0xe6007a,
  },
  {
    index: 3,
    name: 'Hi-Hat / Lead',
    keyLabel: 'K',
    keyCode: 'KeyK',
    color: '#3b82f6',
    hex: 0x3b82f6,
    glowHex: 0x93c5fd,
    emissiveHex: 0x2563eb,
  },
] as const;

export interface FloatingFeedback {
  id: number;
  judgment: JudgmentType;
  lane: LaneIndex;
  points: number;
  isDrop: boolean;
  createdAt: number;
}

export interface HudSnapshot {
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  accuracy: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  notesHit: number;
  totalNotes: number;
  currentTime: number;
  duration: number;
  bpm: number;
  section: SectionType;
  lastJudgment: JudgmentType | null;
  lastJudgmentId: number;
  lastJudgmentLane: LaneIndex | null;
  lastPointsDelta: number;
  scorePulseId: number;
  multiplierLevelUpId: number;
  floatingFeedbacks: FloatingFeedback[];
  dropBannerText: string | null;
  dropBannerId: number;
  progress: number;
  highScore: number;
  isFinished: boolean;
}
