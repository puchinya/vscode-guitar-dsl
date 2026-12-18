export type Localized<T> = { ja: T; en: T };
export type Level = 'beginner' | 'intermediate' | 'advanced';
export type SampleCategory = 'chords' | 'accompaniment' | 'ballad' | 'lead-sheet' | 'solo-tab' | 'jazz' | 'odd-meter' | 'advanced' | 'notation-catalog';

export interface SpecRef {
  source: string;
  section: string;
  reviewedSourceSha256: string;
}

export interface Course {
  id: string;
  title: Localized<string>;
  description: Localized<string>;
  level: Level;
  lessonIds: string[];
}

export type Fraction = { n: number; d: number };
export type ScorePropertyKey = 'title' | 'artist' | 'memo' | 'key' | 'bpm' | 'time' | 'feel' | 'pickup' | 'capo' | 'tuning' | 'measures_per_row' | 'show_rhythm' | 'style_font_size' | 'style_title_size' | 'style_chord_size' | 'style_lyric_size' | 'style_section_size';
export type ExerciseCheck =
  | { kind: 'score-property'; key: ScorePropertyKey; value: string }
  | { kind: 'chord-sequence'; measure: number; chords: Array<{ name: string; label?: string; beat: Fraction }> }
  | { kind: 'rhythm-lengths'; measure: number; beats: Fraction[] }
  | { kind: 'melody-sequence'; measure: number; notes: Array<{ pitches: Array<{ step: 'c'|'d'|'e'|'f'|'g'|'a'|'b'; alter: -1|0|1; octave: number }>; beats: Fraction }> }
  | { kind: 'tab-sequence'; measure: number; voice: number; beats: Array<{ positions: Array<{ string: number; fret: number | null }>; beats: Fraction }> }
  | { kind: 'play-order'; occurrences: Array<{ measure: number; lyricVerse?: number }> }
  | { kind: 'measure-count'; count: number }
  | { kind: 'rhythm-directions'; measure: number; directions: Array<'down' | 'up' | 'rest'> };

export interface Exercise {
  starterExampleId: string;
  solutionExampleId: string;
  hint: Localized<string>;
  explanation: Localized<string>;
  checks: ExerciseCheck[];
}

export interface Step {
  id: string;
  title: Localized<string>;
  exampleIds: string[];
  snippet?: string;
  body: Localized<string>;
  exercise?: Exercise;
}

export interface Lesson {
  id: string;
  title: Localized<string>;
  description: Localized<string>;
  objectives: Localized<string[]>;
  minutes: number;
  specRefs: SpecRef[];
  topicIds: string[];
  steps: Step[];
}

export interface LearningTopic {
  id: string;
  pageId: string;
  parentId: string | null;
  /** Markdown heading depth (1 through 6); this is structural, not a course difficulty. */
  level: number;
  title: Localized<string>;
  body: Localized<string>;
  keywords: Localized<string[]>;
  specRefs: SpecRef[];
}

export interface LearningExample {
  id: string;
  title: Localized<string>;
  description: Localized<string>;
  source: string;
  specRefs: SpecRef[];
  expectedDiagnostics: Array<{ code: string; severity: 'error' | 'warning' }>;
  render: boolean;
  playback: boolean;
}

export interface LearningSample {
  id: string;
  title: Localized<string>;
  description: Localized<string>;
  category: SampleCategory;
  level: Level;
  exampleId: string;
  topicIds: string[];
  specRefs: SpecRef[];
  rights: { license: string; attribution: string };
}

export interface LearningCatalog {
  schemaVersion: 1;
  topics: LearningTopic[];
  courses: Course[];
  lessons: Lesson[];
  examples: LearningExample[];
  samples: LearningSample[];
  topicExamples: Record<string, string[]>;
  topicLessons: Record<string, string[]>;
}

export type ReadonlyDeep<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [K in keyof T]: ReadonlyDeep<T[K]> }
    : T;

export type SearchResult = { kind: 'topic' | 'lesson' | 'sample'; id: string; title: string };
