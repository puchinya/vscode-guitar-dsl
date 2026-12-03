import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { isSurfaceSnapshot } from '../../packages/ui/src/vue/model/protocol';

describe('shared Preview snapshot protocol', () => {
  const snapshot = {
    surface: 'preview',
    surfaceEpoch: '1'.repeat(32),
    attemptId: 'attempt-1',
    revision: 1,
    identity: { surface: 'preview', documentUri: 'file:///score.guitardsl', documentVersion: 2, previewGeneration: 3 },
    progressionPresentation: {
      sessionGeneration: 4,
      candidateId: 'candidate-1',
      side: 'B',
      mode: 'normal',
      canEdit: false
    }
  };

  it('accepts a candidate side as a read-only Preview projection', () => {
    assert.equal(isSurfaceSnapshot(snapshot, 'preview', snapshot.surfaceEpoch), true);
  });

  it('rejects malformed or editable candidate projections', () => {
    assert.equal(isSurfaceSnapshot({ ...snapshot, progressionPresentation: { ...snapshot.progressionPresentation, side: 'C' } }), false);
    assert.equal(isSurfaceSnapshot({ ...snapshot, progressionPresentation: { ...snapshot.progressionPresentation, canEdit: true } }), false);
    assert.equal(isSurfaceSnapshot({ ...snapshot, progressionPresentation: { ...snapshot.progressionPresentation, candidateId: '' } }), false);
  });

  it('continues to accept ordinary Preview snapshots without comparison metadata', () => {
    const { progressionPresentation: _ignored, ...ordinary } = snapshot;
    assert.equal(isSurfaceSnapshot(ordinary, 'preview'), true);
  });
});
