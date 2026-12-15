const POSITION_GAP = 1000;

/**
 * Computes a new fractional position between optional neighbor positions.
 * - Both missing: starts at 1000
 * - Dropped at start (only next): next / 2
 * - Dropped at end (only prev): prev + 1000
 * - Dropped between two items: midpoint (prev + next) / 2
 */
export function computeFractionalPosition(
  prevPosition?: number | null,
  nextPosition?: number | null
): number {
  if (prevPosition != null && nextPosition != null) {
    return (prevPosition + nextPosition) / 2;
  }
  if (prevPosition != null) {
    return prevPosition + POSITION_GAP;
  }
  if (nextPosition != null) {
    return nextPosition / 2;
  }
  return POSITION_GAP;
}

export function getNextAppendPosition(lastPosition?: number | null): number {
  return lastPosition != null ? lastPosition + POSITION_GAP : POSITION_GAP;
}

export function needsPositionRebalance(
  prevPosition?: number | null,
  nextPosition?: number | null
): boolean {
  if (prevPosition == null || nextPosition == null) {
    return false;
  }
  return Math.abs(nextPosition - prevPosition) < 1e-6;
}
