import type { PreviewPreferences } from './protocol';

export const DEFAULT_PREVIEW_PREFERENCES: PreviewPreferences = {
  currentMode: 'single',
  countInEnabled: false,
  metronomeEnabled: false,
  practiceSpeed: 100,
  followEnabled: true,
  guideMelodyVisible: true,
  guideDiagramsVisible: true,
  guideCollapsed: false,
  guideGrid: 'auto',
  guideCompactStartOccurrence: 0
};

/** Validates preferences received across a host boundary; partial legacy values use normalize instead. */
export function isPreviewPreferences(value: unknown): value is PreviewPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const source = value as Record<string, unknown>;
  return (source.currentMode === 'single' || source.currentMode === 'spread' || source.currentMode === 'web')
    && typeof source.countInEnabled === 'boolean'
    && typeof source.metronomeEnabled === 'boolean'
    && Number.isSafeInteger(source.practiceSpeed) && Number(source.practiceSpeed) >= 25
    && Number(source.practiceSpeed) <= 200 && Number(source.practiceSpeed) % 5 === 0
    && typeof source.followEnabled === 'boolean'
    && typeof source.guideMelodyVisible === 'boolean'
    && typeof source.guideDiagramsVisible === 'boolean'
    && typeof source.guideCollapsed === 'boolean'
    && (source.guideGrid === 'auto' || source.guideGrid === '4' || source.guideGrid === '8' || source.guideGrid === '16')
    && Number.isSafeInteger(source.guideCompactStartOccurrence) && Number(source.guideCompactStartOccurrence) >= 0;
}

/** Accepts the old webview state shape and rejects invalid persisted values. */
export function normalizePreviewPreferences(value: unknown): PreviewPreferences {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const currentMode = source.currentMode ?? source.displayMode;
  const practiceSpeed = Number(source.practiceSpeed);
  const startOccurrence = Number(source.guideCompactStartOccurrence);
  return {
    currentMode: currentMode === 'spread' || currentMode === 'web' ? currentMode : 'single',
    countInEnabled: typeof source.countInEnabled === 'boolean' ? source.countInEnabled : false,
    metronomeEnabled: typeof source.metronomeEnabled === 'boolean' ? source.metronomeEnabled : false,
    practiceSpeed: Number.isFinite(practiceSpeed)
      ? Math.max(25, Math.min(200, Math.round(practiceSpeed / 5) * 5)) : 100,
    followEnabled: typeof source.followEnabled === 'boolean' ? source.followEnabled : true,
    guideMelodyVisible: typeof source.guideMelodyVisible === 'boolean' ? source.guideMelodyVisible : true,
    guideDiagramsVisible: typeof source.guideDiagramsVisible === 'boolean' ? source.guideDiagramsVisible : true,
    guideCollapsed: typeof source.guideCollapsed === 'boolean' ? source.guideCollapsed : false,
    guideGrid: source.guideGrid === '4' || source.guideGrid === '8' || source.guideGrid === '16' ? source.guideGrid : 'auto',
    guideCompactStartOccurrence: Number.isSafeInteger(startOccurrence) ? Math.max(0, startOccurrence) : 0
  };
}
