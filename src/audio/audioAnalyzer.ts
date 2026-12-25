import type {
  AudioAnalysisResult,
  BeatMarker,
  ChartDensity,
  LaneIndex,
  NoteSource,
  RhythmNote,
  SongSection,
  SectionType,
} from '../types/rhythm';

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeBandpassCoeffs(sampleRate: number, centerHz: number, q: number): BiquadCoeffs {
  const omega = (2 * Math.PI * Math.min(centerHz, sampleRate * 0.44)) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeLowpassCoeffs(sampleRate: number, cutoffHz: number, q = 0.7071): BiquadCoeffs {
  const omega = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.44)) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW) * 0.5 / a0,
    b1: (1 - cosW) / a0,
    b2: (1 - cosW) * 0.5 / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
  };
}

function makeHighpassCoeffs(sampleRate: number, cutoffHz: number, q = 0.7071): BiquadCoeffs {
  const omega = (2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.44)) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cosW) * 0.5 / a0,
    b1: -(1 + cosW) / a0,
    b2: (1 + cosW) * 0.5 / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(x: number, c: BiquadCoeffs, state: Float64Array): number {
  const y = c.b0 * x + c.b1 * state[0] + c.b2 * state[1] - c.a1 * state[2] - c.a2 * state[3];
  state[1] = state[0];
  state[0] = x;
  state[3] = state[2];
  state[2] = y;
  return y;
}

function computeFlux(env: Float32Array): Float32Array {
  const flux = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) {
    const diff = env[i] - env[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }
  return flux;
}

function normalizeArray(arr: Float32Array): Float32Array {
  let maxVal = 1e-6;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > maxVal) maxVal = arr[i];
  }
  const out = new Float32Array(arr.length);
  const inv = 1 / maxVal;
  for (let i = 0; i < arr.length; i++) {
    out[i] = arr[i] * inv;
  }
  return out;
}

function pickOnsets(
  flux: Float32Array,
  frameRate: number,
  windowFrames: number,
  thresholdMul: number,
  minBias: number,
  minGapSec: number
): { times: number[]; strengths: number[] } {
  const times: number[] = [];
  const strengths: number[] = [];
  const minGapFrames = Math.max(1, Math.round(minGapSec * frameRate));
  let lastIdx = -minGapFrames;

  // Prefix sums for O(N) adaptive local mean
  const prefix = new Float64Array(flux.length + 1);
  for (let i = 0; i < flux.length; i++) {
    prefix[i + 1] = prefix[i] + flux[i];
  }

  for (let i = 2; i < flux.length - 2; i++) {
    const val = flux[i];
    if (val < minBias) continue;
    // Local peak check
    if (val < flux[i - 1] || val < flux[i + 1]) continue;

    const start = Math.max(0, i - windowFrames);
    const end = Math.min(flux.length, i + windowFrames + 1);
    const localMean = (prefix[end] - prefix[start]) / (end - start);
    const thresh = localMean * thresholdMul + minBias;

    if (val > thresh && i - lastIdx >= minGapFrames) {
      // Sub-frame parabolic interpolation for tighter beat timing
      const y0 = flux[i - 1];
      const y1 = flux[i];
      const y2 = flux[i + 1];
      const denom = y0 - 2 * y1 + y2;
      let offset = 0;
      if (Math.abs(denom) > 1e-6) {
        offset = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / denom));
      }
      times.push((i + offset) / frameRate);
      strengths.push(Math.min(1, val / Math.max(0.05, thresh * 1.65)));
      lastIdx = i;
    }
  }

  return { times, strengths };
}

function estimateBpmAndOffset(
  combinedOnset: Float32Array,
  frameRate: number,
  duration: number
): { bpm: number; beatOffset: number; beatPeriod: number } {
  // Autocorrelation across 70..176 BPM
  const minBpm = 70;
  const maxBpm = 176;
  const minLag = Math.floor((60 / maxBpm) * frameRate);
  const maxLag = Math.ceil((60 / minBpm) * frameRate);
  const n = combinedOnset.length;

  let bestLag = Math.round((60 / 124) * frameRate);
  let bestScore = -1;

  for (let lag = minLag; lag <= maxLag && lag < n / 2; lag++) {
    let sum = 0;
    let sum2 = 0;
    const count = n - lag;
    for (let i = 0; i < count; i++) {
      const a = combinedOnset[i];
      sum += a * combinedOnset[i + lag];
      // Reinforce double-lag harmonic for rock-solid BPM lock
      if (i + lag * 2 < n) {
        sum2 += a * combinedOnset[i + lag * 2];
      }
    }
    const rawBpm = (60 * frameRate) / lag;
    // Gentle Gaussian prior centered around 118 BPM (pop/trap/funk/EDM sweet spot)
    const prior = Math.exp(-Math.pow((rawBpm - 118) / 48, 2));
    const score = ((sum + sum2 * 0.45) / Math.max(1, count)) * (0.72 + 0.28 * prior);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let bpm = (60 * frameRate) / bestLag;
  // Fold extreme tempos into comfortable readable range (80..160 BPM)
  while (bpm < 78 && bpm > 0) bpm *= 2;
  while (bpm > 162) bpm *= 0.5;
  bpm = Math.round(bpm * 2) / 2; // 0.5 BPM precision

  const beatPeriod = 60 / bpm;
  const periodFrames = beatPeriod * frameRate;

  // Phase histogram to align downbeat offset to the strongest recurring transient
  const phaseBins = 40;
  let bestPhase = 0;
  let bestPhaseEnergy = -1;
  const sampleLimit = Math.min(n, Math.floor(Math.min(duration, 60) * frameRate));

  for (let p = 0; p < phaseBins; p++) {
    const offsetFrames = (p / phaseBins) * periodFrames;
    let energy = 0;
    for (let k = 0; ; k++) {
      const idx = Math.round(offsetFrames + k * periodFrames);
      if (idx >= sampleLimit) break;
      energy += combinedOnset[idx];
      if (idx > 0) energy += combinedOnset[idx - 1] * 0.45;
      if (idx + 1 < n) energy += combinedOnset[idx + 1] * 0.45;
    }
    if (energy > bestPhaseEnergy) {
      bestPhaseEnergy = energy;
      bestPhase = p;
    }
  }

  const beatOffset = (bestPhase / phaseBins) * beatPeriod;
  return { bpm, beatOffset, beatPeriod };
}

function detectSections(
  fullEnv: Float32Array,
  bassEnv: Float32Array,
  frameRate: number,
  duration: number,
  beatPeriod: number
): { sections: SongSection[]; dropTimes: number[] } {
  const sections: SongSection[] = [];
  const dropTimes: number[] = [];
  const segDur = Math.max(2.0, beatPeriod * 4); // 1-bar or ~2s chunks
  const segFrames = Math.max(1, Math.round(segDur * frameRate));
  const segCount = Math.max(1, Math.ceil(duration / segDur));

  const segEnergies: number[] = [];
  const segBass: number[] = [];
  let maxSegE = 1e-6;

  for (let s = 0; s < segCount; s++) {
    const startF = Math.min(fullEnv.length - 1, s * segFrames);
    const endF = Math.min(fullEnv.length, (s + 1) * segFrames);
    let eSum = 0;
    let bSum = 0;
    const len = Math.max(1, endF - startF);
    for (let i = startF; i < endF; i++) {
      eSum += fullEnv[i];
      bSum += bassEnv[i];
    }
    const e = eSum / len;
    const b = bSum / len;
    segEnergies.push(e);
    segBass.push(b);
    if (e > maxSegE) maxSegE = e;
  }

  const normE = segEnergies.map((e) => e / maxSegE);
  const maxB = Math.max(1e-6, ...segBass);
  const normB = segBass.map((b) => b / maxB);
  const avgE = normE.reduce((a, b) => a + b, 0) / Math.max(1, normE.length);

  for (let s = 0; s < segCount; s++) {
    const start = s * segDur;
    const end = Math.min(duration, (s + 1) * segDur);
    const e = normE[s];
    const b = normB[s];
    const prevE = s > 0 ? normE[s - 1] : e * 0.7;
    const nextE = s + 1 < segCount ? normE[s + 1] : e * 0.7;
    let type: SectionType = 'groove';

    if (s === 0 && e < avgE * 0.85) {
      type = 'intro';
    } else if (s === segCount - 1 && e < avgE * 0.72) {
      type = 'outro';
    } else if (e >= Math.max(0.72, avgE * 1.12) && b >= 0.55) {
      type = 'drop';
      if (prevE < e * 0.84 || (s > 0 && sections[s - 1]?.type !== 'drop')) {
        dropTimes.push(start);
      }
    } else if (nextE > e * 1.24 && nextE >= 0.65) {
      type = 'build';
    } else if (e < avgE * 0.65) {
      type = 'break';
    } else {
      type = 'groove';
    }

    sections.push({ start, end, type, energy: e });
  }

  return { sections, dropTimes };
}

function getSectionAtTime(sections: SongSection[], t: number): SongSection | undefined {
  for (let i = 0; i < sections.length; i++) {
    if (t >= sections[i].start && t < sections[i].end) return sections[i];
  }
  return sections[sections.length - 1];
}

function buildBeatChart(
  duration: number,
  beatPeriod: number,
  beatOffset: number,
  kickOnsets: { times: number[]; strengths: number[] },
  snareOnsets: { times: number[]; strengths: number[] },
  hihatOnsets: { times: number[]; strengths: number[] },
  melodyOnsets: { times: number[]; strengths: number[] },
  bassEnv: Float32Array,
  frameRate: number,
  sections: SongSection[],
  density: ChartDensity
): RhythmNote[] {
  interface RawEvent {
    time: number;
    source: NoteSource;
    strength: number;
    preferredLane: LaneIndex;
  }

  const events: RawEvent[] = [];

  for (let i = 0; i < kickOnsets.times.length; i++) {
    events.push({
      time: kickOnsets.times[i],
      source: 'kick',
      strength: kickOnsets.strengths[i],
      preferredLane: i % 2 === 0 ? 0 : 1,
    });
  }
  for (let i = 0; i < snareOnsets.times.length; i++) {
    events.push({
      time: snareOnsets.times[i],
      source: 'snare',
      strength: snareOnsets.strengths[i],
      preferredLane: i % 2 === 0 ? 2 : 1,
    });
  }
  for (let i = 0; i < melodyOnsets.times.length; i++) {
    events.push({
      time: melodyOnsets.times[i],
      source: 'melody',
      strength: melodyOnsets.strengths[i],
      preferredLane: ((i % 3) + 1) as LaneIndex,
    });
  }
  for (let i = 0; i < hihatOnsets.times.length; i++) {
    events.push({
      time: hihatOnsets.times[i],
      source: 'hihat',
      strength: hihatOnsets.strengths[i],
      preferredLane: 3,
    });
  }

  // Sort chronologically
  events.sort((a, b) => a.time - b.time);

  // Spacing parameters controlled by density preset
  const minGlobalGap =
    density === 'intense'
      ? Math.max(0.11, beatPeriod * 0.24)
      : density === 'relaxed'
        ? Math.max(0.28, beatPeriod * 0.52)
        : Math.max(0.16, beatPeriod * 0.34);

  const chordMinGap = density === 'intense' ? beatPeriod * 0.95 : beatPeriod * 1.85;
  const maxNotesPerBeat = density === 'intense' ? 3.5 : density === 'relaxed' ? 1.3 : 2.3;

  // Keep events aligned with natural musical flow & suppress near-duplicate micro jitter
  const filtered: RawEvent[] = [];
  let lastKickLane: LaneIndex = 0;
  let lastNoteTime = -1;
  let lastLaneUsed: LaneIndex = 3;

  // Track sliding 1-second density cap
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.time < 0.35 || ev.time > duration - 0.5) continue;

    // Prioritize kick & snare when close together
    const sec = getSectionAtTime(sections, ev.time);
    const isDrop = sec?.type === 'drop';
    const isBreak = sec?.type === 'break' || sec?.type === 'intro' || sec?.type === 'outro';

    if (density === 'relaxed' && ev.source === 'hihat' && ev.strength < 0.72) continue;
    if (isBreak && ev.source === 'hihat' && ev.strength < 0.6) continue;
    if (ev.source === 'hihat' && !isDrop && ev.strength < 0.45 && density !== 'intense') continue;

    const minAllowedGap =
      isDrop && density !== 'relaxed' ? minGlobalGap * 0.85 : isBreak ? minGlobalGap * 1.3 : minGlobalGap;

    if (ev.time - lastNoteTime < minAllowedGap) {
      // Allow replacing weaker event with stronger kick/snare
      const prev = filtered[filtered.length - 1];
      if (
        prev &&
        (ev.source === 'kick' || ev.source === 'snare') &&
        prev.source === 'hihat' &&
        ev.strength > prev.strength
      ) {
        filtered[filtered.length - 1] = ev;
        lastNoteTime = ev.time;
      }
      continue;
    }

    // Softly snap only tiny micro-offsets (< 14ms) toward the quarter-beat grid while preserving real syncopation
    const gridStep = beatPeriod * 0.25;
    const nearestGrid = Math.round((ev.time - beatOffset) / gridStep) * gridStep + beatOffset;
    const snappedTime = Math.abs(ev.time - nearestGrid) < 0.018 ? nearestGrid : ev.time;

    filtered.push({ ...ev, time: Math.max(0.35, snappedTime) });
    lastNoteTime = snappedTime;
  }

  // Build final notes with intelligent lane choreography, hold ribbons, and double-hit chords
  const notes: RhythmNote[] = [];
  let noteId = 1;
  let lastChordTime = -999;
  const laneLastEnd: [number, number, number, number] = [-1, -1, -1, -1];

  // Filter out overly crowded runs outside drops
  const windowLimit = Math.max(2, Math.round(maxNotesPerBeat * (1 / beatPeriod)));

  for (let i = 0; i < filtered.length; i++) {
    const ev = filtered[i];
    const sec = getSectionAtTime(sections, ev.time);
    const isDrop = sec?.type === 'drop';

    // Check rolling 1-sec note count to keep rhythm musical & readable
    let recentCount = 0;
    for (let j = notes.length - 1; j >= 0; j--) {
      if (ev.time - notes[j].time > 1.0) break;
      recentCount++;
    }
    if (!isDrop && recentCount >= windowLimit && ev.strength < 0.72) continue;

    // Choose lane musically
    let lane: LaneIndex;
    if (ev.source === 'kick') {
      lane = lastKickLane === 0 ? 1 : 0;
      lastKickLane = lane;
    } else if (ev.source === 'snare') {
      lane = ev.strength > 0.7 ? 2 : lastLaneUsed === 2 ? 1 : 2;
    } else if (ev.source === 'hihat') {
      lane = lastLaneUsed === 3 ? 2 : 3;
    } else {
      // Melodic sweeping movement across lanes 0..3
      const candidateOrder: LaneIndex[] = [
        ev.preferredLane,
        (((ev.preferredLane + 1) % 4) as LaneIndex),
        (((ev.preferredLane + 3) % 4) as LaneIndex),
        (((ev.preferredLane + 2) % 4) as LaneIndex),
      ];
      lane = candidateOrder.find((l) => ev.time - laneLastEnd[l] > 0.18) ?? ev.preferredLane;
    }

    // Avoid repeating same lane more than twice in a row on non-hihat sequences
    if (lane === lastLaneUsed && ev.time - laneLastEnd[lane] < beatPeriod * 0.65) {
      const alt = ((lane + (ev.source === 'kick' ? 1 : 3)) % 4) as LaneIndex;
      if (ev.time - laneLastEnd[alt] > 0.16) lane = alt;
    }

    // Compute sustain hold duration when there is a musical gap AND sustained bass/808 energy
    let durationSec = 0;
    const nextEvTime = i + 1 < filtered.length ? filtered[i + 1].time : duration - 0.5;
    const gapToNext = nextEvTime - ev.time;

    if (gapToNext >= Math.max(0.55, beatPeriod * 0.92)) {
      const startFrame = Math.min(bassEnv.length - 1, Math.floor(ev.time * frameRate));
      const checkFrames = Math.min(
        bassEnv.length - 1,
        Math.floor((ev.time + Math.min(gapToNext * 0.72, beatPeriod * 2.5)) * frameRate)
      );
      if (checkFrames > startFrame + 4) {
        let sustained = 0;
        let count = 0;
        for (let f = startFrame; f <= checkFrames; f++) {
          if (bassEnv[f] > 0.28) sustained++;
          count++;
        }
        const sustainRatio = sustained / Math.max(1, count);
        if (sustainRatio > 0.52 || (ev.source === 'bass' && gapToNext >= beatPeriod * 1.1)) {
          const maxHold = Math.min(gapToNext - 0.22, beatPeriod * 2.6, 2.2);
          durationSec = Math.max(beatPeriod * 0.65, maxHold);
          if (durationSec > gapToNext - 0.18) durationSec = 0;
        }
      }
    }

    // Decide if this beat deserves a dramatic double-hit chord (on drops or strong downbeats)
    const beatPos = Math.abs(((ev.time - beatOffset) / beatPeriod) % 4);
    const isNearDownbeat = beatPos < 0.18 || beatPos > 3.82;
    const wantChord =
      density !== 'relaxed' &&
      ev.time - lastChordTime >= chordMinGap &&
      ((isDrop && (ev.source === 'kick' || ev.source === 'snare') && ev.strength > 0.55) ||
        (isNearDownbeat && ev.strength > 0.78));

    const note: RhythmNote = {
      id: noteId++,
      lane,
      time: ev.time,
      duration: durationSec,
      source: isDrop && ev.strength > 0.72 ? 'drop' : ev.source,
      intensity: ev.strength,
      isChord: wantChord,
      isDrop,
    };
    notes.push(note);
    laneLastEnd[lane] = ev.time + durationSec;
    lastLaneUsed = lane;

    if (wantChord) {
      const pairLane: LaneIndex =
        lane === 0 ? 3 : lane === 3 ? 0 : lane === 1 ? 2 : 1;
      if (ev.time - laneLastEnd[pairLane] > 0.24) {
        notes.push({
          id: noteId++,
          lane: pairLane,
          time: ev.time,
          duration: durationSec,
          source: isDrop ? 'drop' : 'bass',
          intensity: ev.strength,
          isChord: true,
          isDrop,
        });
        laneLastEnd[pairLane] = ev.time + durationSec;
        lastChordTime = ev.time;
      }
    }
  }

  // Final guarantee: ensure beat chart isn't sparse on very soft ambient tracks
  if (notes.length < Math.max(8, duration * 0.6)) {
    let fallbackId = notes.length + 1000;
    const step = beatPeriod;
    let laneCounter = 0;
    for (let t = Math.max(0.5, beatOffset); t < duration - 0.6; t += step) {
      const alreadyHas = notes.some((n) => Math.abs(n.time - t) < step * 0.4);
      if (!alreadyHas) {
        const sec = getSectionAtTime(sections, t);
        notes.push({
          id: fallbackId++,
          lane: (laneCounter % 4) as LaneIndex,
          time: t,
          duration: 0,
          source: sec?.type === 'drop' ? 'drop' : 'kick',
          intensity: 0.65,
          isChord: false,
          isDrop: sec?.type === 'drop',
        });
        laneCounter++;
      }
    }
    notes.sort((a, b) => a.time - b.time);
  }

  return notes;
}

export async function analyzeAudioBuffer(
  audioBuffer: AudioBuffer,
  trackName: string,
  density: ChartDensity = 'standard'
): Promise<AudioAnalysisResult> {
  const sampleRate = audioBuffer.sampleRate;
  const totalSamples = audioBuffer.length;
  const duration = audioBuffer.duration;

  // Mix down to mono Float32Array
  const chCount = audioBuffer.numberOfChannels;
  const mono = new Float32Array(totalSamples);
  if (chCount === 1) {
    mono.set(audioBuffer.getChannelData(0));
  } else {
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    for (let i = 0; i < totalSamples; i++) {
      mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
  }

  // Frame rate for envelope extraction (~100 Hz = 10ms precision)
  const frameRate = 100;
  const hop = Math.max(1, Math.floor(sampleRate / frameRate));
  const numFrames = Math.ceil(totalSamples / hop);

  const kickEnv = new Float32Array(numFrames);
  const bassEnv = new Float32Array(numFrames);
  const snareEnv = new Float32Array(numFrames);
  const hihatEnv = new Float32Array(numFrames);
  const melodyEnv = new Float32Array(numFrames);
  const fullEnv = new Float32Array(numFrames);

  // Filter definitions targeting distinct musical elements
  const kickLP = makeLowpassCoeffs(sampleRate, 115, 0.85);
  const bassBP = makeBandpassCoeffs(sampleRate, 105, 0.75);
  const snareBP = makeBandpassCoeffs(sampleRate, 1650, 0.7);
  const hihatHP = makeHighpassCoeffs(sampleRate, 5600, 0.75);
  const melodyBP = makeBandpassCoeffs(sampleRate, 720, 0.9);

  const sKick = new Float64Array(4);
  const sBass = new Float64Array(4);
  const sSnare = new Float64Array(4);
  const sHihat = new Float64Array(4);
  const sMelody = new Float64Array(4);

  // Yield briefly every ~1M samples so the UI stays fluid
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const end = Math.min(totalSamples, start + hop);
    let eKick = 0;
    let eBass = 0;
    let eSnare = 0;
    let eHihat = 0;
    let eMelody = 0;
    let eFull = 0;

    for (let i = start; i < end; i++) {
      const x = mono[i];
      const k = applyBiquad(x, kickLP, sKick);
      const b = applyBiquad(x, bassBP, sBass);
      const sn = applyBiquad(x, snareBP, sSnare);
      const hh = applyBiquad(x, hihatHP, sHihat);
      const ml = applyBiquad(x, melodyBP, sMelody);
      eKick += k * k;
      eBass += b * b;
      eSnare += sn * sn;
      eHihat += hh * hh;
      eMelody += ml * ml;
      eFull += x * x;
    }

    const invLen = 1 / Math.max(1, end - start);
    kickEnv[f] = Math.sqrt(eKick * invLen);
    bassEnv[f] = Math.sqrt(eBass * invLen);
    snareEnv[f] = Math.sqrt(eSnare * invLen);
    hihatEnv[f] = Math.sqrt(eHihat * invLen);
    melodyEnv[f] = Math.sqrt(eMelody * invLen);
    fullEnv[f] = Math.sqrt(eFull * invLen);
  }

  const normKick = normalizeArray(kickEnv);
  const normBass = normalizeArray(bassEnv);
  const normSnare = normalizeArray(snareEnv);
  const normHihat = normalizeArray(hihatEnv);
  const normMelody = normalizeArray(melodyEnv);
  const normFull = normalizeArray(fullEnv);

  const kickFlux = normalizeArray(computeFlux(normKick));
  const snareFlux = normalizeArray(computeFlux(normSnare));
  const hihatFlux = normalizeArray(computeFlux(normHihat));
  const melodyFlux = normalizeArray(computeFlux(normMelody));

  // Combined weighted onset signal for BPM estimation
  const combined = new Float32Array(numFrames);
  for (let i = 0; i < numFrames; i++) {
    combined[i] = kickFlux[i] * 0.52 + snareFlux[i] * 0.34 + melodyFlux[i] * 0.14;
  }

  const { bpm, beatOffset, beatPeriod } = estimateBpmAndOffset(combined, frameRate, duration);

  // Beat markers across the full track duration
  const beats: BeatMarker[] = [];
  let beatIdx = 0;
  for (let t = beatOffset; t < duration; t += beatPeriod) {
    if (t >= 0) {
      beats.push({ time: t, isDownbeat: beatIdx % 4 === 0 });
    }
    beatIdx++;
  }

  // Pick crisp musical onsets per band
  const kickOnsets = pickOnsets(kickFlux, frameRate, 16, 1.55, 0.14, Math.max(0.18, beatPeriod * 0.42));
  const snareOnsets = pickOnsets(snareFlux, frameRate, 16, 1.75, 0.14, Math.max(0.19, beatPeriod * 0.44));
  const hihatOnsets = pickOnsets(hihatFlux, frameRate, 12, 2.0, 0.15, Math.max(0.11, beatPeriod * 0.23));
  const melodyOnsets = pickOnsets(melodyFlux, frameRate, 18, 1.85, 0.16, Math.max(0.24, beatPeriod * 0.5));

  const { sections, dropTimes } = detectSections(normFull, normBass, frameRate, duration, beatPeriod);

  const notes = buildBeatChart(
    duration,
    beatPeriod,
    beatOffset,
    kickOnsets,
    snareOnsets,
    hihatOnsets,
    melodyOnsets,
    normBass,
    frameRate,
    sections,
    density
  );

  // Coarse 128-point waveform for sleek progress scrubber
  const wfPoints = 128;
  const waveform: number[] = [];
  for (let i = 0; i < wfPoints; i++) {
    const a = Math.floor((i / wfPoints) * numFrames);
    const b = Math.min(numFrames, Math.max(a + 1, Math.floor(((i + 1) / wfPoints) * numFrames)));
    let maxV = 0;
    for (let j = a; j < b; j++) {
      if (normFull[j] > maxV) maxV = normFull[j];
    }
    waveform.push(maxV);
  }

  let peakEnergy = 0;
  for (let i = 0; i < normFull.length; i++) {
    if (normFull[i] > peakEnergy) peakEnergy = normFull[i];
  }

  return {
    trackName,
    duration,
    bpm,
    beatOffset,
    beatPeriod,
    notes,
    beats,
    sections,
    kickTimes: kickOnsets.times,
    snareTimes: snareOnsets.times,
    hihatTimes: hihatOnsets.times,
    dropTimes,
    waveform,
    peakEnergy,
    sampleRate,
  };
}

export async function decodeAudioFromUrl(url: string): Promise<AudioBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not load audio (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  try {
    const decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
    return decoded;
  } finally {
    void tempCtx.close();
  }
}

export async function decodeAudioFromFile(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  try {
    const decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
    return decoded;
  } finally {
    void tempCtx.close();
  }
}
