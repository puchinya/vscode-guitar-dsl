import {
  PRACTICE_GUIDE_COMPACT_MARK_HEIGHT,
  PRACTICE_GUIDE_COMPACT_MARK_WIDTH,
  PRACTICE_GUIDE_COMPACT_REFERENCE_LAYOUT,
  PRACTICE_GUIDE_COMPACT_WAVE_VARIANTS
} from '@guitardsl/core/render/practiceGuideStrokeSvg';

export interface PracticeGuideLayoutOccurrence {
  readonly occurrenceIndex: number;
  readonly measureIndex: number;
  readonly lyricVerse: number;
  readonly svg: string;
  readonly startSeconds: number;
  readonly durationSeconds: number;
}

export interface PracticeGuideLayout {
  readonly laneHeights: Readonly<Record<string, number>>;
  readonly laneTops: Readonly<Record<string, number>>;
  readonly totalHeight: number;
  readonly diagramSize: number;
  readonly lyricFontSize: number;
  readonly grid: number;
  readonly svgs: ReadonlyMap<number, string>;
}

type LayoutNode = SVGElement;
export interface CompactTechniquePlacement {
  readonly centerX: number;
  renderedCenterX?: number;
  readonly paintedWidth: number;
  readonly waveOffset: number;
  readonly waveGrid?: number;
  scale: number;
  blocked?: boolean;
}
interface PackItem {
  readonly nodes: LayoutNode[];
  readonly beat: number;
  readonly event: number;
  readonly order: number;
  width: number;
  readonly anchor: 'start' | 'center';
  readonly naturalPaintedWidth?: number;
}

const XML_HIDDEN_ATTRIBUTE = /\shidden(?=\s*\/?>)/gu;
const textWidthCache = new Map<string, number>();
let measuringSvg: SVGSVGElement | undefined;

function parseSvg(source: string): SVGSVGElement | undefined {
  if (typeof DOMParser === 'undefined') return undefined;
  const parsed = new DOMParser().parseFromString(source.replace(XML_HIDDEN_ATTRIBUTE, ' hidden=""'), 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') return undefined;
  return parsed.documentElement as unknown as SVGSVGElement;
}

function compactTextWidth(text: string, fontSize: number): number {
  return [...String(text)].reduce((sum, glyph) => sum + (/[A-Z0-9]/iu.test(glyph) ? fontSize * 0.62 : fontSize), 0);
}

function measureText(text: string, fontSize: number, reference?: SVGElement): number {
  const body = typeof document === 'undefined' ? undefined : document.body;
  if (!body || typeof getComputedStyle !== 'function') return compactTextWidth(text, fontSize);
  const style = reference?.isConnected ? getComputedStyle(reference) : getComputedStyle(body);
  const fontFamily = style.fontFamily || getComputedStyle(body).fontFamily;
  const fontWeight = style.fontWeight || '400';
  const fontStyle = style.fontStyle || 'normal';
  const letterSpacing = style.letterSpacing || 'normal';
  const key = [fontFamily, fontWeight, fontStyle, letterSpacing, fontSize, text].join('|');
  const cached = textWidthCache.get(key);
  if (cached !== undefined) return cached;
  if (!measuringSvg) {
    measuringSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    measuringSvg.setAttribute('width', '1000');
    measuringSvg.setAttribute('height', '40');
    measuringSvg.setAttribute('aria-hidden', 'true');
    measuringSvg.style.cssText = 'position:fixed;left:-10000px;top:0;overflow:visible;visibility:hidden;pointer-events:none';
    body.appendChild(measuringSvg);
  }
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  node.setAttribute('x', '0');
  node.setAttribute('y', '24');
  node.setAttribute('font-size', String(fontSize));
  node.setAttribute('font-family', fontFamily);
  node.setAttribute('font-weight', fontWeight);
  node.setAttribute('font-style', fontStyle);
  node.setAttribute('letter-spacing', letterSpacing);
  node.textContent = text;
  measuringSvg.appendChild(node);
  let width = Number.NaN;
  try {
    width = node.getComputedTextLength();
    if (!Number.isFinite(width) || width <= 0) width = node.getBBox().width;
  } catch { /* SVG text measurement is not available in every host. */ }
  node.remove();
  if (!Number.isFinite(width) || width < 0) width = compactTextWidth(text, fontSize);
  if (textWidthCache.size > 4096) textWidthCache.clear();
  textWidthCache.set(key, width);
  return width;
}

function compareFractions(left: string, right: string): number {
  const parse = (value: string): [bigint, bigint] => {
    const match = /^(-?\d+)\/(\d+)$/u.exec(value || '0/1');
    return [BigInt(match?.[1] ?? '0'), BigInt(match?.[2] ?? '1')];
  };
  const [leftNumerator, leftDenominator] = parse(left);
  const [rightNumerator, rightDenominator] = parse(right);
  const leftProduct = leftNumerator * rightDenominator;
  const rightProduct = rightNumerator * leftDenominator;
  return leftProduct < rightProduct ? -1 : leftProduct > rightProduct ? 1 : 0;
}

function compactGuideX(beat: number, beats: number, width: number): number {
  return 2 + (Number(beat) || 0) / Math.max(0.000001, beats) * Math.max(0, width - 4);
}

export function compactTechniqueOnsetPositions(startX: number, endX: number, count: number): number[] {
  const safeCount = Math.max(1, Math.floor(Number(count) || 1));
  const step = Math.max(0.001, (Number(endX) - Number(startX)) / safeCount);
  return Array.from({ length: safeCount }, (_, index) => Number(startX) + index * step);
}

export function enforceCompactTechniqueClearance(
  placements: readonly CompactTechniquePlacement[],
  width: number
): CompactTechniquePlacement[] {
  const result = placements.map(item => ({ ...item }));
  const visualCenter = (item: CompactTechniquePlacement): number => {
    const half = item.paintedWidth * item.scale / 2;
    return Math.max(half, Math.min(width - half, item.centerX - item.waveOffset));
  };
  const visualOrder = result.map((placement, sourceIndex) => ({ placement, sourceIndex }))
    .sort((a, b) => visualCenter(a.placement) - visualCenter(b.placement) || a.sourceIndex - b.sourceIndex);
  const blockedPairs = new Set<number>();
  let converged = visualOrder.length < 2;
  for (let pass = 0; pass < Math.max(1, visualOrder.length * 2 + 4); pass++) {
    let changed = false;
    for (let index = 0; index + 1 < visualOrder.length; index++) {
      if (blockedPairs.has(index)) continue;
      const left = visualOrder[index].placement;
      const right = visualOrder[index + 1].placement;
      const leftWave = left.waveGrid === 8 || left.waveGrid === 16;
      const rightWave = right.waveGrid === 8 || right.waveGrid === 16;
      const gap = leftWave && rightWave ? 0.25 : leftWave || rightWave ? 1 : 0;
      const combined = left.paintedWidth * left.scale + right.paintedWidth * right.scale;
      const centerDistance = Math.abs(visualCenter(right) - visualCenter(left));
      const maximum = 2 * centerDistance;
      const available = 2 * (centerDistance - gap) - 0.01;
      if (![combined, maximum, available].every(Number.isFinite) || combined <= available + 0.001) continue;
      if (available <= 0) {
        const factor = Math.min(1, Math.max(0, maximum - 0.01) / Math.max(0.001, combined));
        if (factor < 0.999999) { left.scale *= factor; right.scale *= factor; changed = true; }
        left.blocked = true; right.blocked = true; blockedPairs.add(index);
        continue;
      }
      const factor = Math.min(1, available / Math.max(0.001, combined));
      left.scale *= factor; right.scale *= factor; changed = true;
    }
    if (!changed) { converged = true; break; }
  }
  if (!converged) for (const placement of result) placement.blocked = true;
  for (const placement of result) placement.renderedCenterX = visualCenter(placement);
  return result;
}

function groupTechniquePainters(svg: SVGSVGElement): void {
  const lane = svg.querySelector<SVGGElement>('.practice-guide-compact-technique[data-guide-lane="technique"]');
  if (!lane) return;
  const symbols = Array.from(lane.querySelectorAll<SVGGElement>('.practice-guide-compact-symbol'));
  const labels = Array.from(lane.querySelectorAll<SVGTextElement>('.practice-guide-compact-pm-label'));
  const layer = (name: string): SVGGElement => {
    let group = lane.querySelector<SVGGElement>(`:scope > g[data-guide-painter="${name}"]`);
    if (!group) {
      group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.dataset.guidePainter = name;
    }
    group.replaceChildren();
    return group;
  };
  const waves = layer('waves');
  const attacks = layer('attacks');
  const pm = layer('pm');
  for (const symbol of symbols) {
    (symbol.querySelector('.practice-guide-compact-wave-icon') ? waves : attacks).appendChild(symbol);
  }
  for (const label of labels) pm.appendChild(label);
  lane.replaceChildren(waves, attacks, pm);
}

function applyWideWave(symbol: SVGElement): void {
  const wave = symbol.querySelector<SVGSVGElement>('.practice-guide-compact-wave-icon');
  const path = wave?.querySelector<SVGPathElement>('.practice-guide-wave-path');
  if (!wave || !path) return;
  const master = PRACTICE_GUIDE_COMPACT_WAVE_VARIANTS.wide;
  wave.dataset.guideWaveVariant = 'wide';
  wave.setAttribute('width', master.width.toFixed(3));
  wave.setAttribute('height', String(PRACTICE_GUIDE_COMPACT_MARK_HEIGHT));
  wave.setAttribute('viewBox', `0 0 ${master.width} ${PRACTICE_GUIDE_COMPACT_MARK_HEIGHT}`);
  wave.removeAttribute('preserveAspectRatio');
  path.dataset.guideWaveVariant = 'wide';
  path.dataset.guideWaveWidth = master.width.toFixed(2);
  path.setAttribute('d', master.path);
  symbol.dataset.guideLayoutWidth = String(master.width);
  symbol.dataset.guideLayoutPackedWidth = String(master.width);
}

function lyricGraphemes(text: string): string[] {
  return typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment)
    : [...text];
}

function fitLyricText(text: string, fontSize: number, width: number, reference: SVGElement): string {
  if (measureText(text, fontSize, reference) <= width + 0.05) return text;
  const segments = lyricGraphemes(text);
  if (!segments.length || measureText(segments[0], fontSize, reference) > width + 0.05) return '';
  let low = 1;
  let high = segments.length;
  let best = 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (measureText(segments.slice(0, middle).join(''), fontSize, reference) <= width + 0.05) {
      best = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return segments.slice(0, best).join('');
}

function fitChordText(text: SVGTextElement | null, maximum: number): void {
  if (!text) return;
  const maxWidth = Math.max(0, Number(maximum) || 0);
  const full = text.getAttribute('data-guide-full-text') || text.textContent || '';
  const size = [24, 22, 20, 18, 16, 14].find(candidate => measureText(full, candidate, text) <= maxWidth + 0.05) ?? 14;
  text.setAttribute('font-size', String(size));
      text.style?.setProperty('font-size', `${size}px`);
  text.dataset.guideChordFontSize = String(size);
  const width = measureText(full, size, text);
  text.dataset.guideNaturalWidth = String(width);
  const label = text.closest<SVGGElement>('.practice-guide-compact-chord-name');
  if (label) {
    label.dataset.guideFontSize = String(size);
    label.dataset.guideNaturalWidth = String(width);
  }
  let visible = full;
  if (width > maxWidth + 0.05) {
    let prefix = '';
    let best = '';
    for (const character of lyricGraphemes(full)) {
      const candidate = prefix + character;
      if (measureText(`${candidate}…`, size, text) > maxWidth + 0.05) break;
      best = candidate;
      prefix = candidate;
    }
    visible = best ? `${best}…` : (measureText('…', size, text) <= maxWidth + 0.05 ? '…' : '');
  }
  text.textContent = visible;
}

function packSingleRowLyrics(items: Array<{ node: LayoutNode; beat: number; event: number; order: number; fraction: string }>, beats: number, width: number, fontSize: number): void {
  const ordered = [...items].sort((a, b) => compareFractions(a.fraction, b.fraction) || a.event - b.event || a.order - b.order);
  const placements: Array<{ node: LayoutNode; x: number; available: number }> = [];
  for (let index = 0; index < ordered.length;) {
    let groupEnd = index + 1;
    while (groupEnd < ordered.length && compareFractions(ordered[groupEnd].fraction, ordered[index].fraction) === 0) groupEnd++;
    const startX = compactGuideX(ordered[index].beat, beats, width);
    const nextLeft = groupEnd < ordered.length ? compactGuideX(ordered[groupEnd].beat, beats, width) : width - 2;
    const count = groupEnd - index;
    const groupWidth = Math.max(0, nextLeft - startX);
    for (let itemIndex = index; itemIndex < groupEnd; itemIndex++) {
      const item = ordered[itemIndex];
      const x = startX + (itemIndex - index) * groupWidth / count;
      const itemRight = startX + (itemIndex - index + 1) * groupWidth / count;
      const lyricDuration = Math.max(0, Number(item.node.getAttribute('data-guide-duration-beats')) || 0);
      const melodyDuration = Math.max(0, Number(item.node.getAttribute('data-guide-melody-duration-beats')) || 0);
      const matchingDuration = lyricDuration > 0 && melodyDuration > 0
        ? Math.min(lyricDuration, melodyDuration) : Math.max(lyricDuration, melodyDuration);
      const eventWidth = matchingDuration / beats * Math.max(0, width - 10);
      const available = Math.max(0, Math.min(itemRight - x, eventWidth, width - 2 - x) - 0.25);
      placements.push({ node: item.node, x, available });
    }
    index = groupEnd;
  }
  for (const placement of placements) {
    placement.node.setAttribute('data-guide-row', '0');
    placement.node.setAttribute('data-guide-layout-x', String(placement.x));
    placement.node.setAttribute('data-guide-lyric-available-width', String(placement.available));
    placement.node.setAttribute('data-guide-lyric-font-size', String(fontSize));
    const text = placement.node.querySelector<SVGTextElement>('text');
    if (text) {
      text.setAttribute('data-guide-lyric-font-size', String(fontSize));
      text.setAttribute('font-size', String(fontSize));
      text.style?.setProperty('font-size', `${fontSize}px`);
    }
  }
}

function packPalmMute(items: Array<{ node: LayoutNode; startBeat: number; endBeat: number; startFraction: string; event: number; order: number }>, beats: number, width: number): number {
  const ordered = [...items].sort((a, b) => compareFractions(a.startFraction, b.startFraction) || a.event - b.event || a.order - b.order);
  const rowRights: number[] = [];
  for (const item of ordered) {
    const text = item.node as SVGTextElement;
    const itemWidth = measureText('PM', 9, text);
    const startX = compactGuideX(item.startBeat, beats, width);
    const endX = compactGuideX(item.endBeat, beats, width);
    const center = (startX + endX) / 2;
    const minCenter = 2 + itemWidth / 2;
    const maxCenter = width - 2 - itemWidth / 2;
    const centerX = maxCenter >= minCenter ? Math.max(minCenter, Math.min(maxCenter, center)) : width / 2;
    const left = centerX - itemWidth / 2;
    const right = centerX + itemWidth / 2;
    let row = rowRights.findIndex(edge => edge + 2 <= left + 0.001);
    if (row < 0) row = rowRights.length;
    rowRights[row] = right;
    item.node.setAttribute('data-guide-row', String(row));
    item.node.setAttribute('data-guide-pm-row', String(row));
    item.node.setAttribute('data-guide-layout-x', String(centerX));
    item.node.setAttribute('data-guide-layout-width', String(itemWidth));
  }
  return rowRights.length;
}

/** Reuses the existing compact guide packing rules for the Vue-rendered SVG cards. */
export function computePracticeGuideLayout(
  occurrences: readonly PracticeGuideLayoutOccurrence[],
  slotWidth: number,
  grid: number,
  melodyVisible: boolean,
  diagramsVisible: boolean
): PracticeGuideLayout {
  const width = Math.max(0, slotWidth);
  const inset = 2;
  const maxRows = { lyrics: 0, technique: 0, pm: 0, chord: 0 };
  let diagramSize = Number.POSITIVE_INFINITY;
  let shortestMelody = Number.POSITIVE_INFINITY;
  let shortestLyric = Number.POSITIVE_INFINITY;
  let hasMelody = false;
  let hasLyrics = false;
  const parsed = new Map<number, SVGSVGElement>();
  for (const occurrence of occurrences) {
    const svg = parseSvg(occurrence.svg);
    if (!svg) continue;
    parsed.set(occurrence.occurrenceIndex, svg);
    const beats = Math.max(0.000001, Number(svg.getAttribute('data-guide-measure-beats')) || 4);
    hasMelody ||= svg.querySelector('[data-guide-layout-lane="melody"]') !== null;
    hasLyrics ||= svg.querySelector('[data-guide-layout-lane="lyrics"]') !== null;
    for (const bar of Array.from(svg.querySelectorAll<SVGRectElement>('[data-guide-layout-lane="melody"]'))) {
      if (bar.localName !== 'rect') continue;
      const duration = Math.max(0, Number(bar.getAttribute('data-guide-duration-beats')) || 0);
      if (duration > 0) shortestMelody = Math.min(shortestMelody, duration / beats * Math.max(0, width - 10));
    }
    for (const lyric of Array.from(svg.querySelectorAll<SVGElement>('[data-guide-layout-lane="lyrics"]'))) {
      const lyricDuration = Math.max(0, Number(lyric.getAttribute('data-guide-duration-beats')) || 0);
      const melodyDuration = Math.max(0, Number(lyric.getAttribute('data-guide-melody-duration-beats')) || 0);
      const duration = Math.max(lyricDuration, melodyDuration);
      if (duration > 0) shortestLyric = Math.min(shortestLyric, duration / beats * Math.max(0, width - 10));
    }
  }
  const shortestWidth = Number.isFinite(shortestMelody) ? shortestMelody : Number.isFinite(shortestLyric) ? shortestLyric : 13.25;
  const lyricFontSize = Math.min(13, Math.max(4, Math.floor(Math.max(0, shortestWidth - 0.25) * 100) / 100));

  for (const [occurrenceIndex, svg] of parsed) {
    svg.querySelector('[data-guide-lane="technique"]')?.removeAttribute('data-guide-layout-clearance-state');
    const occurrence = occurrences.find(item => item.occurrenceIndex === occurrenceIndex);
    const selectedVerse = Math.max(1, Number(occurrence?.lyricVerse) || 1);
    const beats = Math.max(0.000001, Number(svg.getAttribute('data-guide-measure-beats')) || 4);
    for (const wave of Array.from(svg.querySelectorAll<SVGElement>('.practice-guide-compact-symbol[data-guide-wave-grid="8"], .practice-guide-compact-symbol[data-guide-wave-grid="16"]'))) applyWideWave(wave);

    const laneItems = { lyrics: [] as Array<{ node: LayoutNode; beat: number; event: number; order: number; fraction: string }>,
      technique: [] as PackItem[], pm: [] as Array<{ node: LayoutNode; startBeat: number; endBeat: number; startFraction: string; event: number; order: number }>,
      chord: new Map<string, PackItem>() };
    let order = 0;
    for (const node of Array.from(svg.querySelectorAll<SVGElement>('[data-guide-layout-item="true"]'))) {
      const lane = node.getAttribute('data-guide-layout-lane') ?? '';
      const waveGrid = Number(node.getAttribute('data-guide-wave-grid'));
      if (lane === 'technique' && waveGrid && waveGrid !== grid) {
        node.setAttribute('display', 'none');
        continue;
      }
      if (lane === 'technique') node.removeAttribute('display');
      const beat = Number(node.getAttribute('data-guide-at-beat')) || 0;
      const event = Number(node.getAttribute('data-guide-event')) || 0;
      const naturalWidth = Math.max(1, Number(node.getAttribute('data-guide-natural-width')) || Number(node.getAttribute('data-guide-layout-width')) || 12);
      const anchor = node.getAttribute('data-guide-layout-anchor') === 'center' ? 'center' : 'start';
      if (lane === 'lyrics') {
        node.setAttribute('data-guide-lyric-font-size', String(lyricFontSize));
        const text = node.localName === 'text' ? node as unknown as SVGTextElement : node.querySelector('text') as SVGTextElement | null;
        if (text) {
          text.setAttribute('font-size', String(lyricFontSize));
          text.setAttribute('data-guide-lyric-font-size', String(lyricFontSize));
          text.style.setProperty('font-size', `${lyricFontSize}px`);
        }
        if ((Number(node.getAttribute('data-guide-verse')) || 1) !== selectedVerse) continue;
        laneItems.lyrics.push({ node, beat, event, order: order++, fraction: node.getAttribute('data-guide-at-fraction') || `${beat}/1` });
      } else if (lane === 'pm-annotation') {
        laneItems.pm.push({ node, startBeat: Number(node.getAttribute('data-guide-start-beat')) || 0,
          endBeat: Number(node.getAttribute('data-guide-end-beat')) || 0,
          startFraction: node.getAttribute('data-guide-pm-run-start-fraction') || `${beat}/1`, event, order: order++ });
      } else if (lane === 'technique') {
        const wavePath = node.querySelector('.practice-guide-wave-path') as SVGPathElement | null;
        const pathWidth = wavePath ? Number(wavePath.getAttribute('data-guide-wave-width')) || naturalWidth : naturalWidth;
        const paintedWidth = wavePath ? Math.max(naturalWidth, pathWidth + Number(wavePath.getAttribute('stroke-width') || 0)) : naturalWidth;
        laneItems.technique.push({ nodes: [node], beat, event, order: order++, width: naturalWidth, naturalPaintedWidth: paintedWidth, anchor });
      } else if (lane === 'chord-pair') {
        const key = node.getAttribute('data-guide-pack-key') || `${occurrenceIndex}:${order}`;
        const existing = laneItems.chord.get(key);
        const isName = node.classList.contains('practice-guide-compact-chord-name');
        const isDiagram = node.classList.contains('practice-guide-compact-diagram-event');
        const initialWidth = isDiagram ? Math.max(0, Math.min(144, width - 4))
          : Math.max(1, Math.min(isName ? naturalWidth : Number(node.getAttribute('data-guide-layout-width')) || naturalWidth, width - 4));
        node.setAttribute('data-guide-layout-width', String(initialWidth));
        if (existing) {
          existing.nodes.push(node);
          existing.width = Math.max(existing.width, initialWidth);
        } else laneItems.chord.set(key, { nodes: [node], beat, event, order: order++, width: initialWidth, anchor: 'center' });
      }
    }

    packSingleRowLyrics(laneItems.lyrics, beats, width, lyricFontSize);
    maxRows.pm = Math.max(maxRows.pm, packPalmMute(laneItems.pm, beats, width));

    const packChord = (items: PackItem[]): void => {
      const ordered = [...items].sort((a, b) => a.beat - b.beat || a.event - b.event || a.order - b.order);
      const centers = ordered.map(item => inset + item.beat / beats * Math.max(0, width - inset * 2));
      for (let index = 0; index < ordered.length; index++) {
        const item = ordered[index];
        const center = centers[index];
        const halfRoom = Math.min(center - inset, width - inset - center,
          index > 0 ? (center - centers[index - 1]) / 2 : Number.POSITIVE_INFINITY,
          index + 1 < centers.length ? (centers[index + 1] - center) / 2 : Number.POSITIVE_INFINITY);
        const intervalWidth = Math.max(0, halfRoom * 2 - 2);
        item.width = Math.max(1, Math.min(item.width, intervalWidth));
        for (const node of item.nodes) {
          node.setAttribute('data-guide-row', '0');
          node.setAttribute('data-guide-layout-x', String(center));
          const isName = node.classList.contains('practice-guide-compact-chord-name');
          const isDiagram = node.classList.contains('practice-guide-compact-diagram-event');
          const assigned = isName ? intervalWidth : isDiagram ? Math.min(144, intervalWidth)
            : Math.min(Math.max(1, Number(node.getAttribute('data-guide-layout-width')) || item.width), intervalWidth);
          node.setAttribute('data-guide-layout-width', String(assigned));
          if (isDiagram) {
            node.setAttribute('data-guide-diagram-available-width', String(assigned));
            diagramSize = Math.min(diagramSize, Number(node.getAttribute('data-guide-layout-width')) || 0);
          }
        }
      }
      maxRows.chord = Math.max(maxRows.chord, ordered.length > 0 ? 1 : 0);
    };
    packChord([...laneItems.chord.values()]);

    const orderedTechnique = [...laneItems.technique].sort((a, b) => a.beat - b.beat || a.event - b.event || a.order - b.order);
    const reference = grid === 8 || grid === 16 ? PRACTICE_GUIDE_COMPACT_REFERENCE_LAYOUT[grid] : undefined;
    const referenceScale = reference ? Math.min(1, Math.max(0, width) / reference.measureWidth) : 1;
    const anchorX = (beat: number): number => reference
      ? (reference.trackInset + beat / beats * reference.trackWidth) * referenceScale
      : compactGuideX(beat, beats, width);
    const trackEnd = reference ? (reference.trackInset + reference.trackWidth) * referenceScale : width - inset;
    const gridCellWidth = reference ? reference.trackWidth * referenceScale / (beats * (grid / 4))
      : Math.max(0, width - inset * 2) / (beats * (grid / 4));
    type Placement = { item: PackItem; node: LayoutNode; itemX: number; paintedWidth: number; waveOffset: number; scale: number; blocked?: boolean };
    const placements: Placement[] = [];
    for (let index = 0; index < orderedTechnique.length;) {
      let end = index + 1;
      while (end < orderedTechnique.length && Math.abs(orderedTechnique[end].beat - orderedTechnique[index].beat) < 0.000001) end++;
      const count = end - index;
      const startX = anchorX(orderedTechnique[index].beat);
      const nextLeft = end < orderedTechnique.length ? anchorX(orderedTechnique[end].beat) : trackEnd;
      const step = Math.max(0.001, (nextLeft - startX) / count);
      const itemPositions = compactTechniqueOnsetPositions(startX, nextLeft, count);
      for (let local = index; local < end; local++) {
        const item = orderedTechnique[local];
        const itemX = itemPositions[local - index];
        for (const node of item.nodes) {
          const paintedWidth = Math.max(item.width, item.naturalPaintedWidth || item.width);
          const waveGrid = Number(node.getAttribute('data-guide-wave-grid'));
          let scale = referenceScale;
          if (reference) {
            const simultaneousFit = count > 1 ? Math.min(1, step / Math.max(0.001, paintedWidth * referenceScale)) : 1;
            const compositeFit = item.width > PRACTICE_GUIDE_COMPACT_MARK_WIDTH
              ? Math.min(1, Math.min(gridCellWidth, step) / Math.max(0.001, paintedWidth * referenceScale)) : 1;
            scale *= Math.min(simultaneousFit, compositeFit);
          } else {
            const interval = Math.max(0, step - 3);
            const cell = Math.max(0, gridCellWidth - 3);
            const edge = Math.max(0, 2 * Math.min(itemX, width - itemX));
            scale = Math.min(1, Math.max(0, Math.min(interval, cell, edge)) / paintedWidth);
          }
          const waveOffset = reference && (waveGrid === 8 || waveGrid === 16)
            ? Math.min(5 * referenceScale, Math.max(0, gridCellWidth - 1 - 17.4 * referenceScale)) : 0;
          placements.push({ item, node, itemX, paintedWidth, waveOffset, scale });
        }
      }
      index = end;
    }
    const adjusted = enforceCompactTechniqueClearance(placements.map(placement => ({
      centerX: placement.itemX,
      paintedWidth: placement.paintedWidth,
      waveOffset: placement.waveOffset,
      waveGrid: Number(placement.node.getAttribute('data-guide-wave-grid')),
      scale: placement.scale
    })), width);
    for (let placementIndex = 0; placementIndex < placements.length; placementIndex++) {
      const placement = placements[placementIndex];
      const adjustedPlacement = adjusted[placementIndex];
      placement.scale = adjustedPlacement.scale;
      placement.blocked = adjustedPlacement.blocked;
      const itemWidth = placement.item.width * placement.scale;
      placement.node.setAttribute('data-guide-layout-width', String(itemWidth));
      placement.node.setAttribute('data-guide-row', '0');
      placement.node.setAttribute('data-guide-layout-anchor-x', String(anchorX(placement.item.beat)));
      placement.node.setAttribute('data-guide-layout-x', String((adjustedPlacement.renderedCenterX ?? adjustedPlacement.centerX) - itemWidth / 2));
      placement.node.setAttribute('data-guide-layout-packed-width', String(itemWidth));
      if (placement.blocked) placement.node.setAttribute('data-guide-layout-clearance-blocked', 'true');
      else placement.node.removeAttribute('data-guide-layout-clearance-blocked');
    }
    const lane = svg.querySelector('[data-guide-lane="technique"]');
    if (placements.some(item => item.blocked)) lane?.setAttribute('data-guide-layout-clearance-state', 'blocked');
    else lane?.removeAttribute('data-guide-layout-clearance-state');
    maxRows.technique = Math.max(maxRows.technique, orderedTechnique.length > 0 ? 1 : 0);
    groupTechniquePainters(svg);
  }

  diagramSize = Number.isFinite(diagramSize) ? Math.max(0, diagramSize) : 0;
  if (diagramSize > 0) {
    for (const svg of parsed.values()) {
      for (const diagram of Array.from(svg.querySelectorAll<SVGElement>('.practice-guide-compact-diagram-event'))) {
        diagram.setAttribute('data-guide-layout-width', String(diagramSize));
      }
    }
  }
  const laneHeights = {
    ruler: 24,
    melody: melodyVisible && hasMelody ? 64 : 0,
    lyrics: hasLyrics ? 28 : 0,
    technique: maxRows.pm > 0 ? PRACTICE_GUIDE_COMPACT_MARK_HEIGHT + 17 + 12 * (maxRows.pm - 1)
      : Math.max(PRACTICE_GUIDE_COMPACT_MARK_HEIGHT + 4, maxRows.technique * (PRACTICE_GUIDE_COMPACT_MARK_HEIGHT + 4)),
    chord: Math.max(24, maxRows.chord * 20 + 4),
    diagrams: diagramsVisible && maxRows.chord ? maxRows.chord * (diagramSize + 4) + 4 : 0
  };
  const techniqueToChordGap = (maxRows.technique > 0 || maxRows.pm > 0) && maxRows.chord > 0 ? 20 : 0;
  const laneTops: Record<string, number> = {};
  let top = laneHeights.ruler;
  for (const name of ['melody', 'lyrics', 'technique', 'chord', 'diagrams']) {
    if (name === 'chord') top += techniqueToChordGap;
    laneTops[name] = top;
    top += laneHeights[name as keyof typeof laneHeights];
  }
  const svgs = new Map<number, string>();
  if (typeof XMLSerializer !== 'undefined') {
    for (const [index, svg] of parsed) svgs.set(index, new XMLSerializer().serializeToString(svg));
  }
  return { laneHeights, laneTops, totalHeight: top, diagramSize, lyricFontSize, grid, svgs };
}

/** Updates playback-only classes and the playhead without replacing a rendered SVG node. */
export function updatePracticeGuideOccurrencePlayback(
  svg: SVGSVGElement,
  occurrence: PracticeGuideLayoutOccurrence,
  grid: number,
  position: number,
  active: boolean
): void {
  const beats = Math.max(0.000001, Number(svg.getAttribute('data-guide-measure-beats')) || 4);
  const progress = occurrence.durationSeconds > 0
    ? Math.max(0, Math.min(1, (position - occurrence.startSeconds) / occurrence.durationSeconds)) : 0;
  const currentBeat = progress * beats;
  const currentOccurrence = position >= occurrence.startSeconds
    && position < occurrence.startSeconds + occurrence.durationSeconds;
  const step = beats / Math.max(1, Number(grid) || 4);
  for (const item of Array.from(svg.querySelectorAll<SVGElement>('[data-guide-layout-item="true"]'))) {
    const lane = item.getAttribute('data-guide-layout-lane') ?? '';
    if (lane === 'melody') {
      const start = Number(item.getAttribute('data-guide-start-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || start;
      item.classList.toggle('is-current', currentOccurrence && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001);
      item.classList.toggle('is-past', currentOccurrence && end <= currentBeat + 0.000001);
    } else if (lane === 'lyrics') {
      const text = item.localName === 'text' ? item as unknown as SVGTextElement : item.querySelector('text') as SVGTextElement | null;
      if (!text) continue;
      const selected = (Number(item.getAttribute('data-guide-verse')) || 1) === occurrence.lyricVerse;
      const start = Number(item.getAttribute('data-guide-start-beat')) || Number(item.getAttribute('data-guide-at-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || start;
      const current = currentOccurrence && selected && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001;
      text.classList.toggle('is-current', current);
      text.classList.toggle('is-past', currentOccurrence && selected && end <= currentBeat + 0.000001);
    } else if (lane === 'pm-annotation') {
      const measureIndex = Number(item.getAttribute('data-guide-measure'));
      const start = Number(item.getAttribute('data-guide-start-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || 0;
      const current = currentOccurrence && measureIndex === occurrence.measureIndex
        && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001;
      const past = currentOccurrence && (measureIndex < occurrence.measureIndex
        || (measureIndex === occurrence.measureIndex && end <= currentBeat + 0.000001));
      item.classList.toggle('is-past', past);
      item.classList.toggle('is-current', current);
      item.classList.toggle('is-next', currentOccurrence && !past && !current);
    } else if (lane === 'technique') {
      try {
        const bounds = (item as SVGGraphicsElement).getBBox();
        const transform = (item as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
        if (bounds.height > 0 && transform) {
          const scale = Math.abs(transform.d);
          const row = Number(item.getAttribute('data-guide-row')) || 0;
          const targetCenterY = row * (PRACTICE_GUIDE_COMPACT_MARK_HEIGHT + 4)
            + 1.3 + PRACTICE_GUIDE_COMPACT_MARK_HEIGHT / 2;
          const translateY = targetCenterY - (bounds.y + bounds.height / 2) * scale;
          if (Math.abs(transform.f - translateY) > 0.001) {
            item.setAttribute('transform', `translate(${transform.e.toFixed(3)} ${translateY.toFixed(3)}) scale(${transform.a.toFixed(4)} ${transform.d.toFixed(4)})`);
          }
        }
      } catch { /* Some embedded WebViews cannot measure a detached or hidden SVG symbol. */ }
      const start = Number(item.getAttribute('data-guide-event-start')) || Number(item.getAttribute('data-guide-at-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-event-end')) || start;
      const slotStart = Number(item.getAttribute('data-guide-slot-start')) || Number(item.getAttribute('data-guide-at-beat')) || 0;
      const waveGrid = Number(item.getAttribute('data-guide-wave-grid'));
      const slotEnd = Math.min(end, slotStart + step);
      const isContinuation = item.getAttribute('data-guide-kind') === 'continuation';
      const current = currentOccurrence && (!isContinuation || waveGrid === Number(grid))
        && currentBeat >= (isContinuation ? slotStart : start) - 0.000001
        && currentBeat < (isContinuation ? slotEnd : Math.min(end, start + step)) - 0.000001;
      const past = currentOccurrence && slotEnd <= currentBeat + 0.000001;
      item.classList.toggle('is-current', current);
      item.classList.toggle('is-past', past);
      item.classList.toggle('is-next', !past && !current);
    } else if (lane === 'chord-pair' && item.classList.contains('practice-guide-compact-chord-name')) {
      const start = Number(item.getAttribute('data-guide-start-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || 0;
      item.classList.toggle('is-current', currentOccurrence && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001);
    }
  }
  const playhead = svg.querySelector<SVGLineElement>('.practice-guide-compact-playhead');
  if (!playhead) return;
  const layoutGrid = Number(grid) || 4;
  const reference = layoutGrid === 8 || layoutGrid === 16 ? PRACTICE_GUIDE_COMPACT_REFERENCE_LAYOUT[layoutGrid] : undefined;
  const width = Number(svg.getAttribute('viewBox')?.split(/\s+/u)[2]) || 0;
  const scale = reference ? Math.min(1, width / reference.measureWidth) : 1;
  const x = reference ? (reference.trackInset + currentBeat / beats * reference.trackWidth) * scale : compactGuideX(currentBeat, beats, width);
  playhead.setAttribute('x1', String(x)); playhead.setAttribute('x2', String(x));
  playhead.setAttribute('y1', '24'); playhead.setAttribute('y2', String(Number(svg.getAttribute('height')) || 0));
  playhead.toggleAttribute('hidden', !active || !currentOccurrence || progress <= 0 || progress >= 1);
}

export function renderPracticeGuideOccurrenceSvg(
  layout: PracticeGuideLayout,
  occurrence: PracticeGuideLayoutOccurrence,
  slotWidth: number,
  position: number,
  active: boolean
): string {
  const source = layout.svgs.get(occurrence.occurrenceIndex) ?? occurrence.svg;
  const svg = parseSvg(source);
  if (!svg || typeof XMLSerializer === 'undefined') return source;
  const width = Math.max(0, slotWidth);
  const height = layout.totalHeight;
  const beats = Math.max(0.000001, Number(svg.getAttribute('data-guide-measure-beats')) || 4);
  svg.setAttribute('viewBox', `0 0 ${width.toFixed(3)} ${height.toFixed(3)}`);
  svg.setAttribute('width', width.toFixed(3));
  svg.setAttribute('height', height.toFixed(3));
  svg.setAttribute('data-guide-grid', String(layout.grid));
  svg.style.width = `${width.toFixed(3)}px`;
  svg.style.height = `${height.toFixed(3)}px`;
  for (const lane of Array.from(svg.querySelectorAll<SVGGElement>('[data-guide-lane]'))) {
    const name = lane.getAttribute('data-guide-lane') ?? '';
    const laneHeight = layout.laneHeights[name] ?? 0;
    const laneTop = layout.laneTops[name] ?? 0;
    lane.setAttribute('transform', `translate(0 ${laneTop.toFixed(3)})`);
    lane.setAttribute('data-guide-lane-top', String(laneTop));
    lane.setAttribute('data-guide-lane-height', String(laneHeight));
    lane.setAttribute('display', laneHeight ? 'inline' : 'none');
  }
  const progress = occurrence.durationSeconds > 0
    ? Math.max(0, Math.min(1, (position - occurrence.startSeconds) / occurrence.durationSeconds)) : 0;
  const currentBeat = progress * beats;
  const step = beats / Math.max(1, Number(svg.getAttribute('data-guide-grid')) || 4);
  const currentOccurrence = position >= occurrence.startSeconds && position < occurrence.startSeconds + occurrence.durationSeconds;
  for (const item of Array.from(svg.querySelectorAll<SVGElement>('[data-guide-layout-item="true"]'))) {
    const lane = item.getAttribute('data-guide-layout-lane') ?? '';
    const beat = Number(item.getAttribute('data-guide-at-beat')) || 0;
    const storedX = item.getAttribute('data-guide-layout-x');
    const x = storedX === null ? compactGuideX(beat, beats, width) : Number(storedX);
    const row = Number(item.getAttribute('data-guide-row')) || 0;
    const rowY = lane === 'chord-pair' && item.classList.contains('practice-guide-compact-diagram-event')
      ? 4 + row * (layout.diagramSize + 4) : row * (lane === 'lyrics' ? 24 : lane === 'chord-pair' ? 20 : 32);
    if (lane === 'melody') {
      if (item.localName === 'rect') {
        const duration = Math.max(0, Number(item.getAttribute('data-guide-duration-beats')) || 0);
        item.setAttribute('x', x.toFixed(3));
        item.setAttribute('y', (Number(item.getAttribute('data-guide-pitch-offset')) || 0).toFixed(3));
        item.setAttribute('width', Math.max(1, duration / beats * Math.max(0, width - 10)).toFixed(3));
      } else item.setAttribute('transform', `translate(${x.toFixed(3)} 16)`);
      const start = Number(item.getAttribute('data-guide-start-beat')) || beat;
      const end = Number(item.getAttribute('data-guide-end-beat')) || start;
      item.classList.toggle('is-current', currentOccurrence && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001);
      item.classList.toggle('is-past', currentOccurrence && end <= currentBeat + 0.000001);
    } else if (lane === 'lyrics') {
      const text = item.localName === 'text' ? item as unknown as SVGTextElement : item.querySelector('text') as SVGTextElement | null;
      const full = item.getAttribute('data-guide-full-text') || text?.getAttribute('data-guide-full-text') || '';
      const selected = (Number(item.getAttribute('data-guide-verse')) || 1) === occurrence.lyricVerse;
      item.toggleAttribute('hidden', !selected);
      if (!selected || !text) continue;
      const fontSize = Math.max(4, Math.min(13, Number(item.getAttribute('data-guide-lyric-font-size')) || layout.lyricFontSize));
      const available = Math.max(0, Number(item.getAttribute('data-guide-lyric-available-width')) || 0);
      const textNode = Array.from(text.childNodes).find(child => child.nodeType === Node.TEXT_NODE);
      if (textNode) textNode.nodeValue = full;
      else text.textContent = full;
      text.removeAttribute('textLength');
      text.removeAttribute('lengthAdjust');
      item.setAttribute('transform', `translate(${x.toFixed(3)} 0)`);
      text.setAttribute('x', '0'); text.setAttribute('y', '19'); text.setAttribute('font-size', String(fontSize));
      item.setAttribute('data-guide-row', '0');
      text.setAttribute('data-guide-row', '0');
      text.setAttribute('data-guide-layout-x', String(x));
      text.setAttribute('data-guide-lyric-available-width', String(available));
      text.setAttribute('data-guide-lyric-font-size', String(fontSize));
      text.style.fontSize = `${fontSize}px`;
      const visibleText = fitLyricText(full, fontSize, available, text);
      const lyricTextNode = Array.from(text.childNodes).find(child => child.nodeType === Node.TEXT_NODE);
      if (lyricTextNode) lyricTextNode.nodeValue = visibleText;
      else text.textContent = visibleText;
      const start = Number(item.getAttribute('data-guide-start-beat')) || beat;
      const end = Number(item.getAttribute('data-guide-end-beat')) || start;
      const current = currentOccurrence && selected && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001;
      text.classList.toggle('is-current', current);
      text.classList.toggle('is-past', currentOccurrence && selected && end <= currentBeat + 0.000001);
      const marker = item.querySelector('.practice-guide-compact-lyric-marker') as SVGCircleElement | null;
      if (marker) {
        marker.setAttribute('cx', Math.min(1.2, Math.max(0.4, available / 2)).toFixed(3));
        marker.setAttribute('cy', '15');
        const visible = visibleText === '';
        marker.toggleAttribute('hidden', !visible);
        item.setAttribute('data-guide-lyric-marker-visible', String(visible));
        item.setAttribute('data-guide-lyric-marker-reason', visible ? 'first-grapheme-does-not-fit-common-size-cell' : '');
      }
    } else if (lane === 'pm-annotation') {
      item.setAttribute('x', x.toFixed(3));
      item.setAttribute('y', String(PRACTICE_GUIDE_COMPACT_MARK_HEIGHT + 11 + (Number(item.getAttribute('data-guide-pm-row')) || 0) * 12));
      item.setAttribute('font-size', '9');
      (item as SVGElement).style?.removeProperty('transform');
      const itemMeasure = Number(item.getAttribute('data-guide-measure'));
      const start = Number(item.getAttribute('data-guide-start-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || 0;
      const current = currentOccurrence && itemMeasure === occurrence.measureIndex
        && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001;
      const past = currentOccurrence && (itemMeasure < occurrence.measureIndex
        || (itemMeasure === occurrence.measureIndex && end <= currentBeat + 0.000001));
      item.classList.toggle('is-past', past);
      item.classList.toggle('is-current', current);
      item.classList.toggle('is-next', currentOccurrence && !past && !current);
    } else if (lane === 'technique') {
      const natural = Math.max(0.001, Number(item.getAttribute('data-guide-natural-width')) || Number(item.getAttribute('data-guide-layout-width')) || 4);
      const packed = Math.max(0, Number(item.getAttribute('data-guide-layout-packed-width')) || natural);
      const waveGrid = Number(item.getAttribute('data-guide-wave-grid'));
      const rightInset = waveGrid === 8 || waveGrid === 16 ? 0 : 2;
      const usable = Math.max(0, Math.min(packed, width - x - rightInset));
      const scale = Math.min(1, usable / natural);
      let visualCenterY = PRACTICE_GUIDE_COMPACT_MARK_HEIGHT / 2;
      try {
        const bounds = (item as SVGGraphicsElement).getBBox();
        if (Number.isFinite(bounds.y) && Number.isFinite(bounds.height) && bounds.height > 0) {
          visualCenterY = bounds.y + bounds.height / 2;
        }
      } catch { /* Detached SVG nodes may not expose getBBox in every host. */ }
      const translateY = rowY + 1.3 + PRACTICE_GUIDE_COMPACT_MARK_HEIGHT / 2 - visualCenterY * scale;
      item.setAttribute('data-guide-layout-scale', scale.toFixed(4));
      item.setAttribute('transform', `translate(${x.toFixed(3)} ${translateY.toFixed(3)}) scale(${scale.toFixed(4)} ${scale.toFixed(4)})`);
      const start = Number(item.getAttribute('data-guide-event-start')) || beat;
      const end = Number(item.getAttribute('data-guide-event-end')) || start;
      const slotStart = Number(item.getAttribute('data-guide-slot-start')) || beat;
      const slotEnd = Math.min(end, slotStart + step);
      const isContinuation = item.getAttribute('data-guide-kind') === 'continuation';
      const current = currentOccurrence && (!isContinuation || waveGrid === Number(svg.getAttribute('data-guide-grid')))
        && currentBeat >= (isContinuation ? slotStart : start) - 0.000001
        && currentBeat < (isContinuation ? slotEnd : Math.min(end, start + step)) - 0.000001;
      const past = currentOccurrence && slotEnd <= currentBeat + 0.000001;
      item.classList.toggle('is-current', current);
      item.classList.toggle('is-past', past);
      item.classList.toggle('is-next', !past && !current);
    } else if (lane === 'chord-pair' && item.classList.contains('practice-guide-compact-chord-name')) {
      item.setAttribute('transform', `translate(${x.toFixed(3)} ${(rowY + 16).toFixed(3)})`);
      const max = Number(item.getAttribute('data-guide-layout-width'));
      fitChordText(item.querySelector('text') as SVGTextElement | null, Number.isFinite(max) ? max : Math.max(0, width - 4));
      const start = Number(item.getAttribute('data-guide-start-beat')) || 0;
      const end = Number(item.getAttribute('data-guide-end-beat')) || 0;
      const current = currentOccurrence && currentBeat >= start - 0.000001 && currentBeat < end - 0.000001;
      item.classList.toggle('is-current', current);
    } else if (lane === 'chord-pair' && item.classList.contains('practice-guide-compact-diagram-event')) {
      const size = Number(item.getAttribute('data-guide-layout-width')) || layout.diagramSize;
      item.setAttribute('transform', `translate(${(x - size / 2).toFixed(3)} ${rowY.toFixed(3)})`);
      const nested = item.querySelector('svg') as SVGSVGElement | null;
      if (nested) {
        nested.setAttribute('x', '0'); nested.setAttribute('y', '0');
        nested.setAttribute('width', size.toFixed(3)); nested.setAttribute('height', size.toFixed(3));
        nested.style.width = `${size.toFixed(3)}px`; nested.style.height = `${size.toFixed(3)}px`;
      }
    }
  }
  for (const boundary of Array.from(svg.querySelectorAll<SVGLineElement>('.practice-guide-measure-boundary'))) {
    const x = boundary.getAttribute('data-guide-boundary-edge') === 'start' ? 0 : width;
    boundary.setAttribute('x1', String(x)); boundary.setAttribute('x2', String(x));
    boundary.setAttribute('y1', '0'); boundary.setAttribute('y2', String(height));
  }
  const playhead = svg.querySelector<SVGLineElement>('.practice-guide-compact-playhead');
  if (playhead) {
    const grid = Number(svg.getAttribute('data-guide-grid')) || 4;
    const reference = grid === 8 || grid === 16 ? PRACTICE_GUIDE_COMPACT_REFERENCE_LAYOUT[grid] : undefined;
    const scale = reference ? Math.min(1, width / reference.measureWidth) : 1;
    const x = reference ? (reference.trackInset + currentBeat / beats * reference.trackWidth) * scale : compactGuideX(currentBeat, beats, width);
    playhead.setAttribute('x1', String(x)); playhead.setAttribute('x2', String(x));
    playhead.setAttribute('y1', '24'); playhead.setAttribute('y2', String(height));
    playhead.toggleAttribute('hidden', !active || !currentOccurrence || progress <= 0 || progress >= 1);
  }
  return new XMLSerializer().serializeToString(svg);
}
