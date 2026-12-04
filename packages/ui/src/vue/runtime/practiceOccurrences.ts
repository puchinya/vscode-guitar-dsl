export interface PracticeOccurrenceReference {
  readonly occurrenceIndex: number;
  readonly measureIndex: number;
  readonly startSeconds: number;
  readonly durationSeconds: number;
}

/** Resolve a score click against playback order, keeping the active occurrence when it matches. */
export function resolveScoreMeasureOccurrence<T extends PracticeOccurrenceReference>(
  occurrences: readonly T[],
  measureIndex: number,
  currentSeconds: number,
  preferredOccurrenceIndex?: number
): T | undefined {
  const matches = occurrences.filter(item => item.measureIndex === measureIndex);
  if (matches.length === 0) return undefined;

  const current = matches.find(item => currentSeconds >= item.startSeconds
    && currentSeconds < item.startSeconds + item.durationSeconds);
  if (current) return current;

  const preferred = matches.find(item => item.occurrenceIndex === preferredOccurrenceIndex);
  if (preferred) return preferred;

  return matches.reduce((nearest, candidate) => {
    const distance = distanceToOccurrence(candidate, currentSeconds);
    const nearestDistance = distanceToOccurrence(nearest, currentSeconds);
    if (distance < nearestDistance) return candidate;
    if (distance > nearestDistance) return nearest;
    const candidateIsFollowing = candidate.startSeconds >= currentSeconds;
    const nearestIsFollowing = nearest.startSeconds >= currentSeconds;
    return candidateIsFollowing && !nearestIsFollowing ? candidate : nearest;
  });
}

function distanceToOccurrence(item: PracticeOccurrenceReference, seconds: number): number {
  if (seconds < item.startSeconds) return item.startSeconds - seconds;
  const end = item.startSeconds + item.durationSeconds;
  return seconds >= end ? seconds - end : 0;
}
