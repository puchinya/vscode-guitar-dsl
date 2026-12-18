import { getLearningCatalog, isLearningSolution } from '@guitardsl/learning';

export type LearningKind = 'section' | 'chapter' | 'topic' | 'lesson' | 'sample' | 'example';
export type LearningRoute = { kind: LearningKind; id: string };
export const sections = ['home', 'quick-start', 'tutorials', 'syntax', 'samples', 'guide', 'troubleshooting', 'recent'] as const;
export const homeRoute: LearningRoute = { kind: 'section', id: 'home' };
const chapterNames = [
  ['概要', 'Overview'], ['字句構造', 'Lexical Structure'], ['ドキュメント構成', 'Document Structure'],
  ['メタデータヘッダー', 'Metadata Headers'], ['セクション見出し', 'Section Headers'],
  ['小節行と小節線', 'Measures and Barlines'], ['コード表記', 'Chords'], ['リズム・ストローク記法', 'Rhythm and Stroke Tokens'],
  ['歌詞記法', 'Lyrics'], ['改ページ記法', 'Page Breaks'], ['レンダリング・レイアウト仕様', 'Rendering and Layout Rules'],
  ['メロディライン', 'Melody Line'], ['音符単位の歌詞', 'Syllable Lyrics'], ['調号・表示設定', 'Key Signature and Display Options'],
  ['完全なサンプルコード', 'Complete Examples'], ['スコアイベントと途中変更', 'Score Events'],
  ['再利用フラグメント', 'Reusable Fragments'], ['同時複数音', 'Note Groups'], ['ギター TAB', 'Guitar Tablature']
] as const;
export function chapterTitle(id: string, locale: 'ja' | 'en'): string {
  return chapterNames[Number(id) - 1]?.[locale === 'ja' ? 0 : 1] ?? id;
}
export function routeKey(route: LearningRoute): string { return route.kind + '/' + route.id; }
export function parseLearningRoute(value: string): LearningRoute | undefined {
  const match = /^(section|chapter|topic|lesson|sample|example)[/]([a-z0-9-]+)$/u.exec(value);
  if (!match) return undefined;
  const kind = match[1] as LearningKind, id = match[2]!;
  const c = getLearningCatalog();
  const valid = kind === 'section' ? (sections as readonly string[]).includes(id)
    : kind === 'chapter' ? /^(?:[1-9]|1[0-9])$/u.test(id)
    : kind === 'topic' ? c.topics.some(x => x.id === id)
    : kind === 'lesson' ? c.lessons.some(x => x.id === id)
    : kind === 'sample' ? c.samples.some(x => x.id === id) : !isLearningSolution(id) && c.examples.some(x => x.id === id);
  return valid ? { kind, id } : undefined;
}
export function routeFromHash(hash: string): LearningRoute | undefined {
  return hash.startsWith('#learning/') ? parseLearningRoute(hash.slice(10)) : undefined;
}
export function recentRoutes(value: unknown): LearningRoute[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap(item => {
    if (typeof item !== 'string' || seen.has(item)) return [];
    const route = parseLearningRoute(item);
    if (!route || route.kind === 'section') return [];
    seen.add(item); return [route];
  }).slice(0, 12);
}

// Search labels and syntax tokens for chapter navigation, including chapters awaiting prose.
const chapterAliases = [
  'overview .guitardsl .gdsl 概要', 'lexical comment # コメント', 'document arrangement 構成',
  'header metadata key: bpm: time: tuning: capo: ヘッダー', 'section [Verse] セクション',
  'measure barline | |: :| % 小節 反復 repeat', 'chord コード', 'rhythm stroke 4.d 8.u arrangement { ストローク 音価',
  'lyrics l: 歌詞', 'page break pagebreak --- 改ページ', 'render layout measures_per_row: レイアウト',
  'melody mel: メロディ', 'syllable lyrics l: 音符 歌詞', 'key signature display options 調号 表示設定',
  'sample example サンプル', 'score event @key: @bpm: スコアイベント', 'let fragment 再利用',
  'note group simultaneous chord 同時複数音', 'tab tablature guitar TAB ギター'
];
export function searchChapters(query: string, locale: 'ja' | 'en'): LearningRoute[] {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim();
  const terms = normalize(query).split(/\s+/u).filter(Boolean);
  if (!terms.length) return [];
  return chapterAliases.flatMap((aliases, index) => {
    const id = String(index + 1);
    const text = normalize(chapterTitle(id, 'ja') + ' ' + chapterTitle(id, 'en') + ' ' + aliases);
    return terms.every(term => text.includes(term)) ? [{ kind: 'chapter' as const, id }] : [];
  });
}
