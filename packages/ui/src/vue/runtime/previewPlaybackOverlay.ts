import type { PlaybackHtmlData } from '../../previewHtml';

export interface PreviewPlaybackOverlayState {
  readonly visible: boolean;
  readonly displayMode: 'single' | 'spread' | 'web';
  readonly position: number;
  readonly occurrences: PlaybackHtmlData['occurrences'];
  readonly follow: boolean;
}

/** Draws the legacy playback highlight into the active score SVG without changing its model. */
export class PreviewPlaybackOverlay {
  private anchor: SVGElement | undefined;
  private system: SVGElement | undefined;
  private highlight: SVGRectElement | undefined;
  private playhead: SVGLineElement | undefined;

  update(state: PreviewPlaybackOverlayState, onFollowTarget?: (target: number) => void): void {
    if (!state.visible) { this.remove(); return; }
    const occurrence = state.occurrences.find(item => state.position >= item.startSeconds
      && state.position < item.startSeconds + item.durationSeconds) ?? state.occurrences.at(-1);
    if (!occurrence) { this.remove(); return; }
    const selector = state.displayMode === 'web' ? '.web-score-container' : '.sheet-pages-wrapper';
    const root = document.querySelector(selector);
    const anchor = Array.from(root?.querySelectorAll<SVGElement>('.playback-measure-anchor') ?? [])
      .find(item => Number(item.getAttribute('data-measure-index')) === occurrence.measureIndex);
    const system = anchor?.closest<SVGElement>('.system');
    if (!anchor || !system) { this.remove(); return; }
    if (this.anchor !== anchor || this.system !== system || !this.highlight?.isConnected || !this.playhead?.isConnected) {
      this.remove();
      this.anchor = anchor;
      this.system = system;
      this.highlight = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      this.highlight.setAttribute('class', 'playback-highlight');
      this.highlight.setAttribute('fill', '#3794ff');
      this.highlight.setAttribute('fill-opacity', '0.13');
      this.highlight.setAttribute('pointer-events', 'none');
      this.playhead = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      this.playhead.setAttribute('class', 'playback-playhead');
      this.playhead.setAttribute('stroke', '#0078d4');
      this.playhead.setAttribute('stroke-width', '1.5');
      this.playhead.setAttribute('pointer-events', 'none');
      system.insertBefore(this.highlight, system.firstChild);
      system.appendChild(this.playhead);
    }

    const x = Number(anchor.getAttribute('x')) || 0;
    const y = Number(anchor.getAttribute('y')) || 0;
    const width = Math.max(0, Number(anchor.getAttribute('width')) || 0);
    const height = Math.max(0, Number(anchor.getAttribute('height')) || 0);
    const progress = occurrence.durationSeconds > 0
      ? Math.max(0, Math.min(1, (state.position - occurrence.startSeconds) / occurrence.durationSeconds)) : 0;
    const durationBeats = Number(anchor.getAttribute('data-playback-duration-beats'));
    const beat = durationBeats * progress;
    const playheadX = playbackColumnX(anchor, beat, durationBeats, progress, x, width);
    for (const [name, value] of Object.entries({ x, y, width, height })) this.highlight.setAttribute(name, String(value));
    this.playhead.setAttribute('x1', String(playheadX));
    this.playhead.setAttribute('x2', String(playheadX));
    this.playhead.setAttribute('y1', String(y));
    this.playhead.setAttribute('y2', String(y + height));
    if (state.follow) followAnchor(anchor, onFollowTarget);
  }

  remove(): void {
    this.highlight?.remove();
    this.playhead?.remove();
    this.anchor = undefined;
    this.system = undefined;
    this.highlight = undefined;
    this.playhead = undefined;
  }
}

function playbackColumnX(anchor: SVGElement, beat: number, durationBeats: number, progress: number, x: number, width: number): number {
  const serialized = anchor.getAttribute('data-playback-columns') || '';
  const columns = serialized.split(';').map(value => {
    const parts = value.split(':');
    return { beat: Number(parts[0]), x: Number(parts[1]) };
  }).filter(column => Number.isFinite(column.beat) && Number.isFinite(column.x));
  if (columns.length === 0 || !Number.isFinite(durationBeats) || durationBeats <= 0) return x + width * progress;
  const targetBeat = Math.max(0, Math.min(durationBeats, beat));
  const exact = columns.find(column => Math.abs(column.beat - targetBeat) < 0.00001);
  if (exact) return exact.x;
  const nextIndex = columns.findIndex(column => column.beat > targetBeat);
  if (nextIndex === 0) {
    const next = columns[0]!;
    const amount = next.beat > 0 ? Math.max(0, Math.min(1, targetBeat / next.beat)) : 1;
    return x + (next.x - x) * amount;
  }
  if (nextIndex > 0) {
    const previous = columns[nextIndex - 1]!;
    const next = columns[nextIndex]!;
    const span = next.beat - previous.beat;
    const amount = span > 0 ? Math.max(0, Math.min(1, (targetBeat - previous.beat) / span)) : 0;
    return previous.x + (next.x - previous.x) * amount;
  }
  const last = columns[columns.length - 1]!;
  const span = durationBeats - last.beat;
  const amount = span > 0 ? Math.max(0, Math.min(1, (targetBeat - last.beat) / span)) : 1;
  return last.x + (x + width - last.x) * amount;
}

function followAnchor(anchor: SVGElement, onFollowTarget?: (target: number) => void): void {
  const rect = anchor.getBoundingClientRect();
  const viewportHeight = Number(window.innerHeight) || 0;
  if (viewportHeight <= 0) return;
  const bandTop = viewportHeight * 0.2;
  const bandBottom = viewportHeight * 0.8;
  if (rect.top >= bandTop && rect.bottom <= bandBottom) return;
  const currentScroll = Number(window.scrollY) || 0;
  const requestedTarget = Math.max(0, currentScroll + (rect.top + rect.bottom) / 2 - viewportHeight / 2);
  const scrollRoot = document.scrollingElement || document.documentElement || document.body;
  const scrollHeight = Number(scrollRoot?.scrollHeight);
  const maxScroll = Math.max(0, (Number.isFinite(scrollHeight) ? scrollHeight : 0) - viewportHeight);
  const target = Math.min(maxScroll, requestedTarget);
  if (Math.abs(target - currentScroll) < 1) return;
  onFollowTarget?.(target);
  window.scrollTo(0, target);
}
