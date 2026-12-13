import { chordKey } from './chordDefinition';
import { expandMeasureRepeat, type ParsedScore } from './compiler';
import { inferCapoForDsl } from './capo';
import { sourcePlayability } from './beginnerMode';
import { buildPlaybackTimeline } from './playbackTimeline';

export interface ScoreAnalysisMetric {
  readonly id: 'notationMeasures' | 'performanceMeasures' | 'chordTypes' | 'duration';
  readonly value: string;
  readonly reason?: string;
}

export interface ScoreChordFrequency {
  readonly key: string;
  readonly name: string;
  readonly label?: string;
  readonly count: number;
}

export interface ScoreAnalysisSection {
  readonly name: string;
  readonly startMeasure: number;
  readonly endMeasure: number;
}

export interface ScoreAnalysisResult {
  readonly metrics: readonly ScoreAnalysisMetric[];
  readonly playability?: { readonly score: number; readonly level: string; readonly recommendedCapo?: number };
  readonly playabilityReason?: string;
  readonly chordFrequencies: readonly ScoreChordFrequency[];
  readonly sections: readonly ScoreAnalysisSection[];
}

function formatDuration(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
}

function explicitSections(score: ParsedScore): ScoreAnalysisSection[] {
  const markers: Array<{ name: string; startMeasure: number }> = [];
  for (const measure of score.measures) {
    const name = measure.sectionName?.trim();
    if (!name) continue;
    const measureNumber = measure.measureIndex + 1;
    markers.push({ name, startMeasure: measureNumber });
  }
  return markers.map((marker, index) => ({
    ...marker,
    endMeasure: index + 1 < markers.length ? markers[index + 1].startMeasure - 1 : score.measures.length
  }));
}

function notationChordFrequencies(score: ParsedScore): ScoreChordFrequency[] {
  const counts = new Map<string, { name: string; label?: string; count: number; firstSeen: number }>();
  let order = 0;
  for (const measure of score.measures) {
    const resolved = expandMeasureRepeat(measure, score.measures);
    for (const chord of resolved.chords) {
      if (!chord.name) continue;
      const key = chordKey(chord.name, chord.label);
      const current = counts.get(key);
      if (current) current.count++;
      else counts.set(key, { name: chord.name, ...(chord.label === undefined ? {} : { label: chord.label }), count: 1, firstSeen: order++ });
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].firstSeen - b[1].firstSeen)
    .map(([key, value]) => ({ key, name: value.name, ...(value.label === undefined ? {} : { label: value.label }), count: value.count }));
}

/** Read-only analysis of the committed GuitarDSL source. It never reads preview transforms or playback state. */
export function buildScoreAnalysis(score: ParsedScore, source: string): ScoreAnalysisResult {
  const timeline = buildPlaybackTimeline(score);
  const invalidPlayOrder = !score.playOrder.valid;
  const performanceCount = invalidPlayOrder ? '—' : String(score.playOrder.occurrences.length);
  const duration = timeline.ok ? formatDuration(timeline.timeline.durationSeconds) : '—';
  const durationReason = !timeline.ok
    ? timeline.code === 'invalidPlayOrder' ? 'Invalid play order' : 'Tempo cannot be resolved'
    : undefined;
  const hasErrors = score.diagnostics.some(item => item.severity === 'error');
  const playabilityResult = score.usedChords.length > 0 && !hasErrors ? sourcePlayability(source) : undefined;
  const capoResult = score.usedChords.length > 0 && !hasErrors ? inferCapoForDsl(source, score) : undefined;
  return {
    metrics: [
      { id: 'notationMeasures', value: String(score.measures.length) },
      { id: 'performanceMeasures', value: performanceCount, ...(invalidPlayOrder ? { reason: 'Invalid play order' } : {}) },
      { id: 'chordTypes', value: String(score.usedChords.length) },
      { id: 'duration', value: duration, ...(durationReason ? { reason: durationReason } : {}) }
    ],
    ...(playabilityResult ? { playability: {
      score: playabilityResult.score, level: playabilityResult.level,
      ...(capoResult?.recommendedCapo === undefined ? {} : { recommendedCapo: capoResult.recommendedCapo })
    } } : { playabilityReason: score.usedChords.length === 0 ? 'No chords are used.' : 'The score or capo is invalid.' }),
    chordFrequencies: notationChordFrequencies(score),
    sections: explicitSections(score)
  };
}
