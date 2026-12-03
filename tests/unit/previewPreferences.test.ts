import * as assert from 'assert';
import { DEFAULT_PREVIEW_PREFERENCES, isPreviewPreferences, normalizePreviewPreferences } from '../../packages/ui/src/vue/model/previewPreferences';

describe('Preview preferences', () => {
  it('restores and normalizes the legacy persisted preference shape', () => {
    assert.deepStrictEqual(normalizePreviewPreferences({
      displayMode: 'spread', countInEnabled: true, metronomeEnabled: true, practiceSpeed: 128,
      followEnabled: false, guideMelodyVisible: false, guideDiagramsVisible: true,
      guideCollapsed: true, guideGrid: '16', guideCompactStartOccurrence: 9
    }), {
      ...DEFAULT_PREVIEW_PREFERENCES, currentMode: 'spread', countInEnabled: true, metronomeEnabled: true,
      practiceSpeed: 130, followEnabled: false, guideMelodyVisible: false, guideCollapsed: true,
      guideGrid: '16', guideCompactStartOccurrence: 9
    });
  });

  it('rejects malformed host messages without replacing saved preferences with defaults', () => {
    assert.strictEqual(isPreviewPreferences({}), false);
    assert.strictEqual(isPreviewPreferences({ ...DEFAULT_PREVIEW_PREFERENCES, practiceSpeed: 203 }), false);
    assert.strictEqual(isPreviewPreferences({ ...DEFAULT_PREVIEW_PREFERENCES, guideCompactStartOccurrence: -1 }), false);
    assert.strictEqual(isPreviewPreferences(DEFAULT_PREVIEW_PREFERENCES), true);
  });
});
