/**
 * Picks the control a direction key should move to, from on-screen boxes.
 *
 * Pure so it can be tested without a DOM: the caller measures the focused
 * element and every candidate with getBoundingClientRect and passes the boxes.
 *
 * A candidate qualifies when it lies past the current box in that direction
 * (fully, give or take a couple of pixels). Among those, the nearest wins,
 * with sideways drift weighted more than distance so Down goes to the control
 * underneath rather than a closer one off to the side.
 */

export type Direction = "up" | "down" | "left" | "right";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Overlap the boxes may share and still count as "past" each other. */
const SLACK = 2;
/** How much sideways drift costs relative to distance along the direction. */
const DRIFT_WEIGHT = 3;

export function pickInDirection(
  from: Box,
  candidates: Box[],
  direction: Direction,
): number {
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;

  candidates.forEach((box, index) => {
    const score = scoreCandidate(from, box, direction);
    if (score !== null && score < bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

function scoreCandidate(from: Box, to: Box, direction: Direction): number | null {
  const vertical = direction === "up" || direction === "down";

  let distance: number;
  switch (direction) {
    case "down":
      distance = to.top - from.bottom;
      break;
    case "up":
      distance = from.top - to.bottom;
      break;
    case "right":
      distance = to.left - from.right;
      break;
    case "left":
      distance = from.left - to.right;
      break;
  }
  if (distance < -SLACK) return null;

  // Sideways drift: zero when the boxes overlap across the direction, else the
  // gap between them.
  const drift = vertical
    ? gap(from.left, from.right, to.left, to.right)
    : gap(from.top, from.bottom, to.top, to.bottom);

  // Left/right stay on the same row: a control on another row is reached with
  // up/down, never by sliding sideways into it.
  if (!vertical && drift > 0) return null;

  return Math.max(distance, 0) + drift * DRIFT_WEIGHT;
}

function gap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  if (bEnd < aStart) return aStart - bEnd;
  if (bStart > aEnd) return bStart - aEnd;
  return 0;
}

/** Arrow keys and WASD (any case) as directions; anything else is null. */
export function directionForKey(key: string): Direction | null {
  switch (key) {
    case "ArrowUp":
    case "w":
    case "W":
      return "up";
    case "ArrowDown":
    case "s":
    case "S":
      return "down";
    case "ArrowLeft":
    case "a":
    case "A":
      return "left";
    case "ArrowRight":
    case "d":
    case "D":
      return "right";
    default:
      return null;
  }
}

/** Whether the key is one of the WASD letters (as opposed to an arrow). */
export function isLetterKey(key: string): boolean {
  return key.length === 1;
}
