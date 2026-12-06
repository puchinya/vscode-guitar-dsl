import assert from 'node:assert/strict';
import { describe, it } from 'mocha';
import { resolveScoreMeasureOccurrence } from '../../packages/ui/src/vue/runtime/practiceOccurrences';

const occurrences = [
  { occurrenceIndex: 0, measureIndex: 0, startSeconds: 0, durationSeconds: 2 },
  { occurrenceIndex: 1, measureIndex: 1, startSeconds: 2, durationSeconds: 2 },
  { occurrenceIndex: 2, measureIndex: 0, startSeconds: 4, durationSeconds: 2 },
  { occurrenceIndex: 3, measureIndex: 2, startSeconds: 6, durationSeconds: 2 }
] as const;

describe('Practice occurrence selection', () => {
  it('keeps the current playback occurrence when a score click selects a repeated measure', () => {
    assert.strictEqual(resolveScoreMeasureOccurrence(occurrences, 0, 4.5)?.occurrenceIndex, 2);
  });

  it('keeps an explicitly selected Guide occurrence when the score click has no active match', () => {
    assert.strictEqual(resolveScoreMeasureOccurrence(occurrences, 0, 2.5, 2)?.occurrenceIndex, 2);
  });

  it('chooses the nearest playback-order occurrence and prefers the following one on a tie', () => {
    assert.strictEqual(resolveScoreMeasureOccurrence(occurrences, 0, 3)?.occurrenceIndex, 2);
  });
});
