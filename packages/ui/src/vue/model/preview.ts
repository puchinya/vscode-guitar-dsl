import type { ParsedScore, VisualSourceBinding } from '@guitardsl/core/compiler';
import type { BeginnerPreviewUiModel } from '@guitardsl/core/beginnerMode';
import type { CapoPreviewUiModel } from '@guitardsl/core/capo';
import type { PageOrientation, PageSize } from '@guitardsl/core/render/layout';
import type { PlaybackHtmlData, PracticeGuideData } from '../../previewHtml';
import type { PreviewPageModel, PreviewSnapshot } from './protocol';

/** Render output that can cross a Webview boundary without sending executable code. */
export interface PreviewModel {
  readonly identity: PreviewSnapshot['identity'];
  readonly title: string;
  readonly locale: 'ja' | 'en';
  readonly labels: Readonly<Record<string, string>>;
  readonly score: ParsedScore;
  readonly pages: readonly PreviewPageModel[];
  readonly continuousSvg: string;
  readonly dimensions: { readonly sheetMaxWidthPx: number; readonly continuousMaxWidthPx: number };
  readonly pageSize: PageSize;
  readonly orientation: PageOrientation;
  readonly visualBindings: readonly VisualSourceBinding[];
  readonly mode: 'normal' | 'edit' | 'practice';
  readonly canEdit: boolean;
  readonly capo?: CapoPreviewUiModel;
  readonly beginner: BeginnerPreviewUiModel;
  readonly restoreHints: {
    readonly scoreScrollTop?: number;
    readonly visualElementId?: string;
    readonly visualEditFocusId?: string;
    readonly focusControl?: string;
  };
  readonly playback: PlaybackHtmlData;
  readonly practiceGuide: PracticeGuideData;
}

export function samePageSvg(previous: PreviewPageModel | undefined, next: PreviewPageModel | undefined): boolean {
  return previous !== undefined && next !== undefined && previous.key === next.key && previous.svg === next.svg;
}

export function stablePreviewPageKey(index: number): string {
  return `page:${Math.max(0, Math.floor(index))}`;
}
